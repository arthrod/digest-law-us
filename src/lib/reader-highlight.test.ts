import { describe, expect, test } from "bun:test";

import {
  computeBlockNodeSlices,
  resolveHighlightQuery,
} from "./reader-highlight";

describe("resolveHighlightQuery", () => {
  test("prefers explicit ?highlight= parameter", () => {
    expect(
      resolveHighlightQuery(
        "https://digest.law/evidence-law/proof-of-writings/?highlight=best+evidence#overview",
        "https://digest.law/search/?q=ignored"
      )
    ).toBe("best evidence");
  });

  test("falls back to same-origin /search/?q= referrer", () => {
    expect(
      resolveHighlightQuery(
        "https://digest.law/evidence-law/proof-of-writings/",
        "https://digest.law/search/?q=%22best+evidence%22+rule"
      )
    ).toBe('"best evidence" rule');
  });

  test("ignores cross-origin referrers and 1-character queries", () => {
    expect(
      resolveHighlightQuery(
        "https://digest.law/evidence-law/proof-of-writings/",
        "https://evil.example/search/?q=hearsay"
      )
    ).toBe("");
    expect(
      resolveHighlightQuery(
        "https://digest.law/evidence-law/proof-of-writings/?highlight=a"
      )
    ).toBe("");
  });
});

describe("computeBlockNodeSlices", () => {
  test("slices matches within a single text node", () => {
    /* oxlint-disable eslint/sort-vars -- destructure and slices read earlier declarators (TDZ) */
    const text = "The best evidence rule requires the original writing.",
      { byNode, marksAdded } = computeBlockNodeSlices(
        [text],
        "original writing"
      ),
      slices = byNode.get(0) ?? [];
    /* oxlint-enable eslint/sort-vars */
    expect(marksAdded).toBe(2);
    expect(slices.map((s) => text.slice(s.start, s.end))).toEqual([
      "original",
      "writing",
    ]);
  });

  test("matches quoted phrases spanning across inline element boundaries", () => {
    const nodes = ["Under the ", "best evidence", " rule, duplicates qualify."],
      // oxlint-disable-next-line eslint/sort-vars -- destructure reads nodes (TDZ)
      { byNode, marksAdded } = computeBlockNodeSlices(
        nodes,
        '"best evidence rule"'
      );
    // One logical phrase span split across node 1 and node 2 shares markIndex 0.
    expect(marksAdded).toBe(1);
    expect(byNode.get(1)).toEqual([{ end: 13, markIndex: 0, start: 0 }]);
    expect(byNode.get(2)).toEqual([{ end: 5, markIndex: 0, start: 0 }]);
  });

  test("preserves whitespace-only text nodes between inline elements", () => {
    const nodes = ["due", " ", "process"],
      // oxlint-disable-next-line eslint/sort-vars -- destructure reads nodes (TDZ)
      { byNode, marksAdded } = computeBlockNodeSlices(nodes, '"due process"');
    expect(marksAdded).toBe(1);
    expect(byNode.get(0)).toEqual([{ end: 3, markIndex: 0, start: 0 }]);
    expect(byNode.get(2)).toEqual([{ end: 7, markIndex: 0, start: 0 }]);
  });

  test("honors remainingBudget cap", () => {
    const { marksAdded } = computeBlockNodeSlices(
      ["rule one, rule two, rule three, rule four"],
      "rule",
      2
    );
    expect(marksAdded).toBe(2);
  });
});
