/**
 * Build-time markdown rendering for source chunks, using Astro's own
 * markdown pipeline (@astrojs/markdown-remark). Source text never passes
 * through the content-layer store (see src/loaders/sources.ts) — each
 * source page renders exactly its own ≤200 KB slice here.
 */
import path from "node:path";

import type { MarkdownRenderer } from "@astrojs/markdown-remark";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";

import { CORPUS_DIR } from "@/corpus.config";

import { parseFrontmatterLoose } from "./frontmatter";
import { readCorpusFile } from "./read-corpus";
import { remarkFixHeadingMarkers } from "./remark-fix-heading-markers";
import { remarkStripFmEcho } from "./remark-strip-fm-echo";

let processorPromise: Promise<MarkdownRenderer> | null = null;

function getProcessor(): Promise<MarkdownRenderer> {
  // Sources are prose, not code — skip syntax highlighting for speed, while
  // applying the same frontmatter-echo and stray-`## ##` heading cleanups as
  // astro.config.ts.
  processorPromise ??= createMarkdownProcessor({
    remarkPlugins: [remarkStripFmEcho, remarkFixHeadingMarkers],
    syntaxHighlight: false,
  });
  return processorPromise;
}

/** Render a markdown string through the shared source/audit processor (exported for unit tests). */
export async function renderMarkdownString(markdown: string): Promise<string> {
  const processor = await getProcessor(),
    result = await processor.render(markdown);
  return result.code;
}

const CACHE_MAX = 8,
  /** Tiny LRU for frontmatter-stripped source contents (32.7 MB max each). */
  contentCache = new Map<string, string>(),
  corpusRoot = path.resolve(process.cwd(), CORPUS_DIR);

/**
 * Stand-in body for a file deleted from the live corpus after content sync
 * listed it (see read-corpus.ts): the page still renders, saying so, instead
 * of a missing file aborting a day-long build.
 */
function vanished(relFile: string): string {
  console.warn(
    `[render-md] ${relFile} was deleted from the corpus during the build`
  );
  return "> This document is no longer in the corpus. It was removed while this edition of the site was being built.\n";
}

/** Frontmatter-stripped source text, or `null` if the file was deleted (never cached). */
async function readSourceContent(relFile: string): Promise<string | null> {
  const hit = contentCache.get(relFile);
  if (hit !== undefined) {
    contentCache.delete(relFile);
    contentCache.set(relFile, hit);
    return hit;
  }
  // oxlint-disable-next-line eslint/one-var -- the read must stay behind the cache-hit early return
  const raw = await readCorpusFile(path.join(corpusRoot, relFile));
  if (raw === null) {
    return null;
  }
  // Loose, because a few machine-written corpus files carry frontmatter
  // that is not loadable YAML. The loader already logged the warning and
  // recorded spans over the body this recovers; throwing here instead would
  // take the whole build down over one unparseable `tags:` line.
  // oxlint-disable-next-line eslint/one-var -- must follow the deleted-file check above
  const { content } = parseFrontmatterLoose(raw);
  contentCache.set(relFile, content);
  if (contentCache.size > CACHE_MAX) {
    const oldest = contentCache.keys().next().value;
    if (oldest !== undefined) {
      contentCache.delete(oldest);
    }
  }
  return content;
}

export interface RenderedChunk {
  html: string;
}

/**
 * Render a whole corpus markdown file that is held out of the content store
 * (see src/loaders/audits.ts). Frontmatter is stripped before rendering, the
 * same way the content layer would have done it.
 *
 * Deliberately not cached: each file is rendered once, for its own page, and
 * holding them would reintroduce exactly the memory pressure that keeping
 * them out of the store is meant to avoid.
 */
export async function renderCorpusFile(relFile: string): Promise<string> {
  const raw =
      (await readCorpusFile(path.join(corpusRoot, relFile))) ??
      vanished(relFile),
    { content } = parseFrontmatterLoose(raw),
    // oxlint-disable-next-line eslint/sort-vars -- keep the awaited read before processor init
    processor = await getProcessor(),
    result = await processor.render(content);
  return result.code;
}

export async function renderSourceChunk(
  relFile: string,
  span: { start: number; end: number }
): Promise<RenderedChunk> {
  const content = await readSourceContent(relFile),
    // A deleted file has no text for the loader's spans to index into: every
    // part renders the whole notice rather than a slice of it.
    slice =
      content === null
        ? vanished(relFile)
        : content.slice(span.start, span.end),
    // oxlint-disable-next-line eslint/sort-vars -- result depends on slice, so no sorted order exists
    processor = await getProcessor(),
    // oxlint-disable-next-line eslint/sort-vars -- result depends on slice, so no sorted order exists
    result = await processor.render(slice);
  return { html: result.code };
}
