import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { defineCollection } from "astro:content";

import { CORPUS_DIR, PREVIEW_MODE } from "@/corpus.config";
import { digestSchema } from "@/lib/digest-schema";
import { readFrontmatterExcludes } from "@/lib/frontmatter-excludes";
import { previewBundles } from "@/lib/preview";
import { mtimeGlob } from "@/loaders/mtime-glob";
import { sourcesLoader } from "@/loaders/sources";

/** Keep raw corpus paths as ids — the URL scheme derives from them. */
const rawId = ({ entry }: { entry: string }) =>
    entry.replace(/\.(?<ext>md|mdx|json)$/u, ""),
  /**
   * Preview builds narrow every glob to the selected bundle directories, so
   * the content layer never reads the rest of the corpus. This is the whole
   * point of preview mode: filtering after the load would still pay for it.
   * Off in a normal build, where the set is empty and patterns are unchanged.
   */
  // oxlint-disable-next-line eslint/sort-vars -- declared in dependency order (rawId, previewDirs, scoped are used below); sorting would hit the TDZ
  previewDirs = PREVIEW_MODE ? [...(await previewBundles(CORPUS_DIR))] : [],
  /**
   * Digests whose frontmatter fails digestSchema, as recorded by
   * scripts/check-digest-frontmatter.ts at the start of `pnpm run build`.
   * Left out of the glob so one malformed digest drops one page instead of
   * aborting the build after hours of content sync.
   */
  // oxlint-disable-next-line eslint/sort-vars -- kept beside the other glob inputs; no sorted order exists for this declaration (TDZ)
  frontmatterExcludes = await readFrontmatterExcludes(),
  scoped = (patterns: string[]): string[] => {
    if (!PREVIEW_MODE) {
      return patterns;
    }
    const excludes = patterns.filter((p) => p.startsWith("!")),
      includes = patterns.filter((p) => !p.startsWith("!"));
    return [
      ...previewDirs.flatMap((dir) => includes.map((p) => `${dir}/${p}`)),
      ...excludes,
    ];
  },
  // oxlint-disable-next-line eslint/sort-vars -- digests uses scoped/rawId above; sorting would hit the TDZ
  digests = defineCollection({
    loader: mtimeGlob({
      base: CORPUS_DIR,
      generateId: rawId,
      pattern: scoped([
        "**/*.md",
        "!**/index.md",
        "!**/timestamp.md",
        "!**/caselaw_index.md",
        "!**/statutory_index.md",
        "!**/_source_snippet_audit.md",
        "!**/sources/**",
        ...frontmatterExcludes,
      ]),
      /**
       * The glob loader stores the raw markdown *and* the rendered HTML for
       * every entry. Nothing reads `entry.body` for digests — the views call
       * `render()`, which uses the rendered copy — so the raw copy is dead
       * weight in the content store, and at corpus scale it is not a small
       * amount: the whole store is serialized to one string by `devalue`, and
       * a build that crosses V8's maximum string length dies with an
       * "Invalid string length" filesystem error rather than anything that
       * names the real cause. Digests and audits are the two largest
       * collections; caselaw/statutory keep their bodies because
       * `IndexView` reads them directly.
       */
      retainBody: false,
    }),
    schema: digestSchema,
  }),
  // oxlint-disable-next-line eslint/sort-vars -- indexSchema must precede caselaw/statutory, which use it (TDZ)
  indexSchema = z
    .object({
      description: z.string().default(""),
      folio_area: z.string().optional(),
      folio_objective: z.string().optional(),
      issue_id: z.string().optional(),
      source_counts: z
        .object({
          caselaw: z.number().optional(),
          secondary: z.number().optional(),
          statutory: z.number().optional(),
        })
        .partial()
        .optional(),
      source_profile: z.string().optional(),
      timestamp: z.coerce.string().optional(),
      title: z.string().optional(),
      type: z.string().optional(),
    })
    .passthrough(),
  // oxlint-disable-next-line eslint/sort-vars -- caselaw uses indexSchema above; sorting would hit the TDZ
  caselaw = defineCollection({
    loader: glob({
      base: CORPUS_DIR,
      generateId: rawId,
      pattern: scoped(["**/caselaw_index.md", ...frontmatterExcludes]),
    }),
    schema: indexSchema,
  }),
  statutory = defineCollection({
    loader: glob({
      base: CORPUS_DIR,
      generateId: rawId,
      pattern: scoped(["**/statutory_index.md", ...frontmatterExcludes]),
    }),
    schema: indexSchema,
  }),
  // oxlint-disable-next-line eslint/sort-vars -- audits uses scoped/rawId above; sorting would hit the TDZ
  audits = defineCollection({
    loader: glob({
      base: CORPUS_DIR,
      generateId: rawId,
      pattern: scoped(["**/_source_snippet_audit.md", ...frontmatterExcludes]),
      /** Rendered by `AuditView` via `render()`; see the note on `digests`. */
      retainBody: false,
    }),
    schema: z
      .object({
        description: z.string().default(""),
        resource: z.string().optional(),
        timestamp: z.coerce.string().optional(),
        title: z.string().optional(),
        type: z.string().optional(),
      })
      .passthrough(),
  }),
  /** run.json provenance manifests (1,552+ bundles; absent = pre-provenance) */
  // oxlint-disable-next-line eslint/sort-vars -- no sorted order exists (caselaw/statutory need indexSchema first); keep original order
  runs = defineCollection({
    loader: glob({
      base: CORPUS_DIR,
      generateId: rawId,
      /** A corrupt manifest would abort content sync; the preflight excludes it. */
      pattern: scoped(["**/run.json", ...frontmatterExcludes]),
    }),
    schema: z
      .object({
        config: z.record(z.string(), z.any()).optional(),
        evidence: z.record(z.string(), z.any()).optional(),
        // Newer manifests: array of {path, sha256, bytes}. Oldest (June 2026):
        // a role→filename map. Kept loose; consumers must check the shape.
        files: z.any().optional(),
        issue: z.record(z.string(), z.any()).optional(),
        manifest_version: z.number().optional(),
        probe: z.record(z.string(), z.any()).optional(),
        run: z
          .object({
            attempts: z.number().optional(),
            duration_seconds: z.number().optional(),
            finished_at: z.string().optional(),
            retained_sources: z.number().optional(),
            started_at: z.string().optional(),
            visited_urls: z.number().nullish(),
          })
          .partial()
          .optional(),
      })
      .passthrough(),
  }),
  /** Retained source documents — metadata + chunk spans only (see loader). */
  // oxlint-disable-next-line eslint/sort-vars -- no sorted order exists (caselaw/statutory need indexSchema first); keep original order
  sources = defineCollection({
    loader: sourcesLoader(CORPUS_DIR),
    schema: z.object({
      bundle: z.string(),
      bytes: z.number(),
      chars: z.number(),
      /** sha256 of the retained text — the entry digest's view of content
       *  that never enters the store (see loaders/sources.ts). */
      contentSha: z.string(),
      description: z.string().default(""),
      parts: z.number(),
      relFile: z.string(),
      resource: z.string().default(""),
      retained: z.string().default(""),
      slug: z.string(),
      spans: z.array(z.object({ end: z.number(), start: z.number() })),
      tags: z.array(z.string()).default([]),
      title: z.string(),
    }),
  });

// oxlint-disable-next-line eslint/one-var -- Astro requires the exported `collections`; the helpers above stay module-private
export const collections = {
  audits,
  caselaw,
  digests,
  runs,
  sources,
  statutory,
};
