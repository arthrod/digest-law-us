/**
 * Pure helpers for post-search reader highlighting on digest, source, audit,
 * and authority-index pages. Keeps query extraction and text-node span slicing
 * testable without a browser DOM.
 */

import { highlightMarks, parseHighlight } from "./highlight";

export interface TextChunkOffset {
  end: number;
  index: number;
  start: number;
}

export interface NodeMarkSlice {
  end: number;
  markIndex: number;
  start: number;
}

/** Maximum `<mark>` nodes created on a single page so broad prefix queries stay instant. */
export const MAX_READER_MARKS = 250;

// oxlint-disable-next-line eslint/one-var -- MAX_READER_MARKS is exported separately above
const SEARCH_PATHS = new Set(["/search", "/search/"]);

/**
 * Resolve the highlight query for the current page visit:
 * 1. Explicit `?highlight=` query parameter on `pageHref`.
 * 2. Same-origin `/search/?q=` `referrerHref` when navigating from search.
 */
export function resolveHighlightQuery(
  pageHref: string,
  referrerHref = ""
): string {
  try {
    const url = new URL(pageHref),
      // oxlint-disable-next-line eslint/sort-vars -- explicit reads url (TDZ)
      explicit = url.searchParams.get("highlight")?.trim() ?? "";
    if (explicit.length >= 2) {
      return explicit;
    }
    if (!referrerHref) {
      return "";
    }
    // oxlint-disable-next-line eslint/one-var -- parsed only when referrerHref is non-empty
    const ref = new URL(referrerHref);
    if (ref.origin !== url.origin || !SEARCH_PATHS.has(ref.pathname)) {
      return "";
    }
    // oxlint-disable-next-line eslint/one-var -- read after same-origin /search/ guard
    const fromSearch = ref.searchParams.get("q")?.trim() ?? "";
    return fromSearch.length >= 2 ? fromSearch : "";
  } catch {
    return "";
  }
}

/**
 * Concatenate the strings of a single block element's text nodes and compute
 * per-node `[start, end]` UTF-16 slices for every matched highlight span.
 *
 * Joining text nodes within a block (`<p>`, `<li>`, `<blockquote>`, …) lets
 * multi-word phrases and `NEAR<n>` match across inline `<em>`, `<strong>`,
 * and `<a>` boundaries without ever bleeding across separate paragraphs.
 */
export function computeBlockNodeSlices(
  nodeTexts: readonly string[],
  rawQuery: string,
  remainingBudget = MAX_READER_MARKS,
  startingMarkIndex = 0
): {
  byNode: Map<number, NodeMarkSlice[]>;
  marksAdded: number;
} {
  const byNode = new Map<number, NodeMarkSlice[]>(),
    parsed = parseHighlight(rawQuery);
  if (
    remainingBudget <= 0 ||
    nodeTexts.length === 0 ||
    parsed.terms.length === 0
  ) {
    return { byNode, marksAdded: 0 };
  }

  // Build cumulative UTF-16 offsets for each text node in the block.
  // oxlint-disable-next-line eslint/one-var -- chunks depends on early-return guard above
  const chunks: TextChunkOffset[] = [];
  let chunkIdx = 0,
    cursor = 0,
    marksAdded = 0;
  for (const [index, text] of nodeTexts.entries()) {
    const end = cursor + text.length;
    if (text.length > 0) {
      chunks.push({ end, index, start: cursor });
    }
    cursor = end;
  }
  if (chunks.length === 0) {
    return { byNode, marksAdded: 0 };
  }

  // oxlint-disable-next-line eslint/one-var -- spans computed after non-empty chunks check
  const combined = nodeTexts.join(""),
    // oxlint-disable-next-line eslint/sort-vars -- spans reads combined (TDZ)
    spans: [number, number][] = highlightMarks(parsed, combined).slice(
      0,
      remainingBudget
    );
  if (spans.length === 0) {
    return { byNode, marksAdded: 0 };
  }

  for (const [spanStart, spanEnd] of spans) {
    while (
      chunkIdx < chunks.length &&
      (chunks[chunkIdx]?.end ?? 0) <= spanStart
    ) {
      chunkIdx += 1;
    }
    // A single phrase span may cross multiple inline text nodes; share the same markIndex.
    // oxlint-disable-next-line eslint/one-var -- currentMarkIndex depends on marksAdded loop counter
    const currentMarkIndex = startingMarkIndex + marksAdded;
    let touched = false,
      walkIdx = chunkIdx;
    while (walkIdx < chunks.length) {
      const chunk = chunks[walkIdx];
      if (!chunk || chunk.start >= spanEnd) {
        break;
      }
      // oxlint-disable-next-line eslint/one-var -- localEnd/localStart depend on chunk
      const localEnd = Math.min(spanEnd, chunk.end) - chunk.start,
        localStart = Math.max(spanStart, chunk.start) - chunk.start;
      if (localEnd > localStart) {
        const list = byNode.get(chunk.index);
        if (list) {
          list.push({
            end: localEnd,
            markIndex: currentMarkIndex,
            start: localStart,
          });
        } else {
          byNode.set(chunk.index, [
            { end: localEnd, markIndex: currentMarkIndex, start: localStart },
          ]);
        }
        touched = true;
      }
      walkIdx += 1;
    }
    if (touched) {
      marksAdded += 1;
    }
  }

  return { byNode, marksAdded };
}
