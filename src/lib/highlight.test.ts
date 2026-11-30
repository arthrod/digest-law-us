import { describe, expect, test } from "bun:test";

import { highlightMarks, parseHighlight, scanTokens } from "./highlight";
import { tokensRaw } from "./textsearch";

function marked(query: string, text: string): string[] {
  return highlightMarks(parseHighlight(query), text).map(([start, end]) =>
    text.slice(start, end)
  );
}

describe("highlight", () => {
  test("scanTokens cuts text identically to tokensRaw (including NFD marks, soft hyphens, and dropping lone dashes)", () => {
    const sample =
      "Under 17 U.S.C. § 105; No. 19-1392, 2008/115/CE, 3.000 dollars, attorney-client - privilege, 12-ab, 1.2.3., Cy-Près, re\u0301sume\u0301, negli\u00ADgence, ½";
    expect(
      scanTokens(sample).map((span) => sample.slice(span.start, span.end))
    ).toEqual(tokensRaw(sample));
  });

  test("folds diacritics and ignores stopwords", () => {
    expect(
      marked("cy-pres of the trust", "The Cy-Près doctrine of the trust")
    ).toEqual(["Cy-Près", "trust"]);
  });

  test("widens prefix* wildcards", () => {
    expect(marked("arbitrat*", "arbitration, arbitrator, arbitrary")).toEqual([
      "arbitration",
      "arbitrator",
    ]);
  });

  test("marks exact phrases as one span and lets stopwords match any single token", () => {
    expect(
      marked(
        '"breach of contract"',
        "a breach of contract, a breach material contract, a breach contract"
      )
    ).toEqual(["breach of contract", "breach material contract"]);
  });

  test("never marks NOT or - excluded terms or parenthesized groups", () => {
    expect(marked("waiver NOT criminal", "waiver in criminal cases")).toEqual([
      "waiver",
    ]);
    expect(marked("waiver -criminal", "waiver in criminal cases")).toEqual([
      "waiver",
    ]);
    expect(
      marked(
        "lease NOT (residential OR farm) rent",
        "farm lease, residential rent"
      )
    ).toEqual(["lease", "rent"]);
  });

  test("marks proximity terms only where they appear within the window", () => {
    expect(
      marked(
        "jury NEAR3 waiver",
        "the jury trial waiver stands, while much later a jury hears another issue"
      )
    ).toEqual(["jury", "waiver"]);
  });

  test("treats punctuation inside a bare token as a phrase and drops bare operators", () => {
    expect(marked("sec.1983", "sec. 1983 and section 1983")).toEqual([
      "sec. 1983",
    ]);
    expect(parseHighlight("AND OR NOT").terms).toEqual([]);
    expect(parseHighlight("of the").terms).toEqual([]);
  });
});
