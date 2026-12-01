/**
 * 1. Writes the american-legal-digest SKILL.md from its hand-written template
 *    (src/skills/american-legal-digest/SKILL.template.md — edit THAT file,
 *    never the published copies) plus the "areas of law" block generated from
 *    the committed concept registry: every live top-level area, its route and
 *    its concept count (src/lib/agent-skills.ts).
 * 2. Mirrors SKILL.md + agents/openai.yaml + references/*.md identically into:
 *      - public/.well-known/agent-skills/american-legal-digest/
 *      - skills/american-legal-digest/ (npx skills add arthrod/digest-law-us)
 *      - plugins/digest-law/skills/american-legal-digest/ (Claude/Codex plugin)
 * 3. Rebuilds public/.well-known/agent-skills/index.json (Agent Skills
 *    discovery v0.2.0) from every `<name>/SKILL.md` beside it: name and
 *    description from the YAML frontmatter, digest = sha256 of the file's
 *    bytes (src/lib/agent-skills.ts).
 *
 *   bun scripts/agent-skills-index.ts
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  areasBlock,
  skillEntry,
  topLevelAreas,
  withAreas,
} from "../src/lib/agent-skills";
import { allConcepts } from "../src/lib/concept-ids";
import { toCatalog } from "../src/lib/mcp-catalog";
import { buildZip } from "../src/lib/zip";

const ROOT = path.join(import.meta.dirname, ".."),
  SKILL_ZIP = path.join(
    ROOT,
    "public/downloads/american-legal-digest-skill.zip"
  ),
  SRC_SKILL = path.join(ROOT, "src/skills/american-legal-digest"),
  TARGETS = [
    path.join(ROOT, "public/.well-known/agent-skills/american-legal-digest"),
    path.join(ROOT, "skills/american-legal-digest"),
    path.join(ROOT, "plugins/digest-law/skills/american-legal-digest"),
  ],
  WELL_KNOWN_DIR = path.join(ROOT, "public/.well-known/agent-skills");

async function writeIfChanged(
  filePath: string,
  content: string | Uint8Array
): Promise<boolean> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const file = Bun.file(filePath),
    nextBytes =
      typeof content === "string" ? new TextEncoder().encode(content) : content;
  if (await file.exists()) {
    const prevBytes = await file.bytes();
    if (
      prevBytes.byteLength === nextBytes.byteLength &&
      Buffer.compare(prevBytes, nextBytes) === 0
    ) {
      return false;
    }
  }
  await writeFile(filePath, nextBytes);
  return true;
}

async function collectCompanionFiles(
  baseDir: string,
  relDir = ""
): Promise<string[]> {
  const dirPath = relDir ? path.join(baseDir, relDir) : baseDir,
    entries = await readdir(dirPath, { withFileTypes: true }),
    found: string[] = [];
  for (const entry of entries) {
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      found.push(...(await collectCompanionFiles(baseDir, relPath)));
    } else if (entry.name !== "SKILL.template.md") {
      found.push(relPath);
    }
  }
  return found.toSorted();
}

// oxlint-disable-next-line eslint/one-var -- runs after helper declarations
const areas = topLevelAreas(toCatalog(allConcepts()).concepts);
if (areas.length === 0) {
  console.error("No live top-level area in the registry; SKILL.md left as is.");
  process.exit(1);
}

// oxlint-disable-next-line eslint/one-var -- computed after areas check
const companions = await collectCompanionFiles(SRC_SKILL),
  nextSkillMd = withAreas(
    await Bun.file(path.join(SRC_SKILL, "SKILL.template.md")).text(),
    areasBlock(areas, "https://digest.law")
  ),
  zipEntries = [
    {
      data: new TextEncoder().encode(nextSkillMd),
      name: "american-legal-digest/SKILL.md",
    },
  ];

let changedCount = 0;
for (const relFile of companions) {
  const raw = new Uint8Array(await readFile(path.join(SRC_SKILL, relFile)));
  zipEntries.push({
    data: raw,
    name: `american-legal-digest/${relFile}`,
  });
}
for (const target of TARGETS) {
  if (await writeIfChanged(path.join(target, "SKILL.md"), nextSkillMd)) {
    changedCount += 1;
  }
  for (const relFile of companions) {
    const raw = await readFile(path.join(SRC_SKILL, relFile));
    if (await writeIfChanged(path.join(target, relFile), raw)) {
      changedCount += 1;
    }
  }
}
if (await writeIfChanged(SKILL_ZIP, buildZip(zipEntries))) {
  changedCount += 1;
}

console.log(
  `american-legal-digest: ${areas.length} areas synced across ${TARGETS.length} targets + skill zip (${changedCount === 0 ? "unchanged" : `${changedCount} file(s) updated`})`
);

// oxlint-disable-next-line eslint/one-var -- the index is read only after SKILL.md is synced
const entries = await readdir(WELL_KNOWN_DIR, { withFileTypes: true }),
  names = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted(),
  skills = await Promise.all(
    names.map(async (name) =>
      skillEntry(
        name,
        await Bun.file(path.join(WELL_KNOWN_DIR, name, "SKILL.md")).bytes()
      )
    )
  );

await writeIfChanged(
  path.join(WELL_KNOWN_DIR, "index.json"),
  `${JSON.stringify(
    {
      $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
      skills,
    },
    null,
    2
  )}\n`
);
console.log(`agent-skills/index.json: ${skills.length} skill(s)`);
