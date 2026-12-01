/**
 * The static discovery documents under public/.well-known/, public/, skills/,
 * and plugins/: what an agent fetches before it fetches anything else.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import type { SkillEntry } from "./agent-skills";
import { AREAS_END, AREAS_START, skillEntry } from "./agent-skills";
import { readZip } from "./zip";

const PUBLIC = new URL("../../public/", import.meta.url),
  ROOT = new URL("../../", import.meta.url),
  SITE = "https://digest.law",
  SKILL_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u,
  read = (path: string) => Bun.file(new URL(path, PUBLIC)),
  readRoot = (path: string) => Bun.file(new URL(path, ROOT)),
  // oxlint-disable-next-line eslint/sort-vars -- catalog, headers and index use read (TDZ)
  catalog = (await read(".well-known/api-catalog").json()) as {
    linkset: Record<string, { href: string; type?: string }[] | string>[];
  },
  // oxlint-disable-next-line eslint/sort-vars -- see above
  headers = await read("_headers").text(),
  // oxlint-disable-next-line eslint/sort-vars -- see above
  index = (await read(".well-known/agent-skills/index.json").json()) as {
    $schema: string;
    skills: SkillEntry[];
  };

function stripGeneratedAreas(md: string): string {
  const end = md.indexOf(AREAS_END),
    start = md.indexOf(AREAS_START);
  if (start === -1 || end === -1 || end < start) {
    return md;
  }
  return `${md.slice(0, start)}${AREAS_START}\n${AREAS_END}${md.slice(end + AREAS_END.length)}`;
}

function hrefs(): string[] {
  return catalog.linkset.flatMap((entry) =>
    Object.entries(entry).flatMap(([key, value]) =>
      key === "anchor"
        ? [String(value)]
        : (value as { href: string }[]).map((l) => l.href)
    )
  );
}

describe("API catalog (RFC 9727)", () => {
  test("is a linkset whose every URL is absolute on digest.law", () => {
    expect(catalog.linkset.length).toBeGreaterThan(0);
    for (const href of hrefs()) {
      expect(href.startsWith(`${SITE}/`)).toBe(true);
    }
  });

  test("describes the MCP endpoint by its server card", () => {
    const mcp = catalog.linkset.find((entry) => entry.anchor === `${SITE}/mcp`);
    expect(mcp?.["service-desc"]).toEqual([
      {
        href: `${SITE}/.well-known/mcp/server-card.json`,
        type: "application/json",
      },
    ]);
  });

  test("every linked static discovery document exists under public/", async () => {
    const local = hrefs()
      .map((href) => new URL(href).pathname)
      .filter(
        (path) =>
          path.startsWith("/.well-known/") ||
          path === "/openapi.json" ||
          path === "/llms.txt"
      );
    for (const path of local) {
      expect(await read(path.slice(1)).exists()).toBe(true);
    }
  });

  test("is served as application/linkset+json", () => {
    expect(headers).toMatch(
      /\/\.well-known\/api-catalog\n\s+Content-Type: application\/linkset\+json/u
    );
  });
});

describe("Agent Skills index (v0.2.0) and multi-target sync", () => {
  test("declares the v0.2.0 discovery schema", () => {
    expect(index.$schema).toBe(
      "https://schemas.agentskills.io/discovery/0.2.0/schema.json"
    );
    expect(index.skills.length).toBeGreaterThan(0);
  });

  test("every skill name follows the naming rule", () => {
    for (const skill of index.skills) {
      expect(skill.name).toMatch(SKILL_NAME);
      expect(skill.name).not.toContain("--");
    }
  });

  test("every digest is the sha256 of the published SKILL.md", async () => {
    for (const skill of index.skills) {
      const bytes = await read(skill.url.slice(1)).bytes(),
        digest = createHash("sha256").update(bytes).digest("hex");
      expect(skill.type).toBe("skill-md");
      // A mismatch means a SKILL.md changed: run `pnpm run skills:index`.
      expect(skill.digest).toBe(`sha256:${digest}`);
    }
  });

  test("every index entry is what its SKILL.md frontmatter says", async () => {
    for (const skill of index.skills) {
      const bytes = await read(skill.url.slice(1)).bytes();
      expect(skillEntry(skill.name, bytes)).toEqual(skill);
    }
  });

  test("published SKILL.md matches SKILL.template.md outside generated area counts and mirrors identically to skills/ and plugins/", async () => {
    const pluginCopy = await readRoot(
        "plugins/digest-law/skills/american-legal-digest/SKILL.md"
      ).text(),
      repoSkillCopy = await readRoot(
        "skills/american-legal-digest/SKILL.md"
      ).text(),
      templateText = await readRoot(
        "src/skills/american-legal-digest/SKILL.template.md"
      ).text(),
      wellKnownCopy = await read(
        ".well-known/agent-skills/american-legal-digest/SKILL.md"
      ).text();

    // Area counts are refreshed on `pnpm run skills:index` / `pnpm run build`;
    // comparing outside the generated block catches template drift without
    // breaking CI when hourly concept-ids.json sync PRs land between builds.
    expect(stripGeneratedAreas(wellKnownCopy)).toBe(
      stripGeneratedAreas(templateText)
    );
    expect(repoSkillCopy).toBe(wellKnownCopy);
    expect(pluginCopy).toBe(wellKnownCopy);

    for (const rel of [
      "agents/openai.yaml",
      "references/install-mcp.md",
      "references/corpus-and-provenance.md",
      "references/verification-and-traps.md",
    ]) {
      const srcText = await readRoot(
        `src/skills/american-legal-digest/${rel}`
      ).text();
      expect(
        await read(
          `.well-known/agent-skills/american-legal-digest/${rel}`
        ).text()
      ).toBe(srcText);
      expect(await readRoot(`skills/american-legal-digest/${rel}`).text()).toBe(
        srcText
      );
      expect(
        await readRoot(
          `plugins/digest-law/skills/american-legal-digest/${rel}`
        ).text()
      ).toBe(srcText);
    }
  });
});

describe("Plugins, registry manifests, CITATION.cff, and LLM guides", () => {
  test("Claude Code and OpenAI Codex plugin manifests point to existing assets and .mcp.json", async () => {
    const claudeMarket = (await readRoot(
        ".claude-plugin/marketplace.json"
      ).json()) as {
        plugins: { name: string; source: string; version: string }[];
      },
      claudePlugin = (await readRoot(
        "plugins/digest-law/.claude-plugin/plugin.json"
      ).json()) as { mcpServers: string; name: string; version: string },
      codexMarket = (await readRoot(
        ".agents/plugins/marketplace.json"
      ).json()) as {
        plugins: { policy: { authentication: string } }[];
      },
      codexPlugin = (await readRoot(
        "plugins/digest-law/.codex-plugin/plugin.json"
      ).json()) as {
        interface: { brandColor: string; logo: string };
        version: string;
      },
      pluginMcp = (await readRoot("plugins/digest-law/.mcp.json").json()) as {
        mcpServers: Record<string, { url: string }>;
      },
      rootMcp = (await readRoot(".mcp.json").json()) as {
        mcpServers: Record<string, { url: string }>;
      };

    expect(claudeMarket.plugins[0]?.name).toBe("digest-law");
    expect(claudePlugin.version).toBe(codexPlugin.version);
    expect(codexMarket.plugins[0]?.policy.authentication).toBe("NONE");
    expect(codexPlugin.interface.brandColor).toBe("#00274c");
    expect(await readRoot("plugins/digest-law/assets/icon.png").exists()).toBe(
      true
    );
    expect(pluginMcp).toEqual(rootMcp);
    expect(rootMcp.mcpServers["digest-law"]?.url).toBe(`${SITE}/mcp`);
  });

  test("glama.json, llms.txt, llms-install.md, and CITATION.cff are valid and consistent", async () => {
    const cff = await readRoot("CITATION.cff").text(),
      rootGlama = await readRoot("glama.json").json(),
      wellKnownGlama = await read(".well-known/glama.json").json();
    expect(wellKnownGlama).toEqual(rootGlama);
    expect(await read("llms.txt").text()).toContain(`${SITE}/mcp`);
    expect(await readRoot("llms-install.md").text()).toContain(
      "npx skills add arthrod/digest-law-us"
    );
    expect(cff).toContain("cff-version: 1.2.0");
    // Any orcid field in CFF 1.2.0 must be a valid https://orcid.org/0000-... URI.
    for (const line of cff.split("\n")) {
      const match = /^\s*orcid:\s*"?(?<val>[^"\s]+)"?/u.exec(line);
      if (match?.groups?.val) {
        expect(match.groups.val).toMatch(
          /^https:\/\/orcid\.org\/\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/u
        );
      }
    }
  });

  test("security.txt (RFC 9116), opensearch.xml, and _headers security baseline are valid", async () => {
    const headerRules = await read("_headers").text(),
      opensearch = await read("opensearch.xml").text(),
      securityTxt = await read(".well-known/security.txt").text(),
      // oxlint-disable-next-line eslint/sort-vars -- reads securityTxt (TDZ)
      expiresMatch = /^Expires:\s*(?<iso>.+)$/mu.exec(securityTxt);

    expect(securityTxt).toContain("Contact: mailto:arthur@digest.law");
    expect(securityTxt).toContain(
      `Canonical: ${SITE}/.well-known/security.txt`
    );
    expect(expiresMatch?.groups?.iso).toBeDefined();
    expect(Date.parse(expiresMatch?.groups?.iso ?? "")).toBeGreaterThan(
      Date.now()
    );

    expect(opensearch).toContain("<OpenSearchDescription");
    expect(opensearch).toContain(`${SITE}/search/?q={searchTerms}`);

    expect(headerRules).toContain(
      "Strict-Transport-Security: max-age=31536000"
    );
    expect(headerRules).toContain("Cross-Origin-Opener-Policy: same-origin");
    expect(headerRules).toContain(
      "Content-Type: application/opensearchdescription+xml; charset=utf-8"
    );
    expect(headerRules).toContain("Content-Type: application/zip");
  });

  test("downloadable skill .zip has valid Central Directory, CRC-32, and matches skill sources", async () => {
    /* oxlint-disable eslint/sort-vars -- entries/byName/zippedSkill read earlier declarators (TDZ) */
    const decoder = new TextDecoder(),
      publishedSkill = await read(
        ".well-known/agent-skills/american-legal-digest/SKILL.md"
      ).text(),
      zipBytes = await read(
        "downloads/american-legal-digest-skill.zip"
      ).bytes(),
      entries = readZip(zipBytes),
      byName = new Map(entries.map((entry) => [entry.name, entry.data])),
      zippedSkill = decoder.decode(
        byName.get("american-legal-digest/SKILL.md")
      );
    /* oxlint-enable eslint/sort-vars */

    expect(entries.map((entry) => entry.name)).toEqual([
      "american-legal-digest/agents/openai.yaml",
      "american-legal-digest/references/corpus-and-provenance.md",
      "american-legal-digest/references/install-mcp.md",
      "american-legal-digest/references/verification-and-traps.md",
      "american-legal-digest/SKILL.md",
    ]);

    expect(stripGeneratedAreas(zippedSkill)).toBe(
      stripGeneratedAreas(publishedSkill)
    );

    for (const rel of [
      "agents/openai.yaml",
      "references/corpus-and-provenance.md",
      "references/install-mcp.md",
      "references/verification-and-traps.md",
    ]) {
      const disk = await readRoot(
        `src/skills/american-legal-digest/${rel}`
      ).text();
      expect(decoder.decode(byName.get(`american-legal-digest/${rel}`))).toBe(
        disk
      );
    }
  });
});
