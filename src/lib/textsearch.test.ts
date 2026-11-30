import { describe, expect, test } from "bun:test";

import {
  contentChunks,
  isStopword,
  matchesParsedQuery,
  parseQuery,
  tokenize,
} from "./textsearch";

function matches(query: string, text: string): boolean {
  return matchesParsedQuery(parseQuery(query), tokenize(text));
}

describe("tokenize", () => {
  test("keeps legal docket numbers, dates, and statutory identifiers whole", () => {
    expect(tokenize("Rule 10b-5 and 17 U.S.C. § 105")).toEqual([
      "rule",
      "10b-5",
      "and",
      "17",
      "u",
      "s",
      "c",
      "105",
    ]);
    expect(tokenize("No. 19-1392, decided 2022-06-24")).toEqual([
      "no",
      "19-1392",
      "decided",
      "2022-06-24",
    ]);
    expect(tokenize("directive 2008/115/CE")).toEqual([
      "directive",
      "2008/115",
      "ce",
    ]);
  });

  test("folds diacritics and ligatures while preserving legal negations", () => {
    expect(tokenize("Cy-Près without prejudice")).toEqual([
      "cy-pres",
      "without",
      "prejudice",
    ]);
    expect(isStopword("of")).toBe(true);
    expect(isStopword("not")).toBe(false);
    expect(isStopword("without")).toBe(false);
  });

  test("splits content chunks on stopwords", () => {
    expect(
      contentChunks(tokenize("waiver of jury trial in civil actions"))
    ).toEqual([
      ["jury", "trial"],
      ["civil", "actions"],
    ]);
  });
});

describe("parseQuery and matchesParsedQuery", () => {
  test("matches multi-word queries in any word order on word boundaries", () => {
    expect(matches("jury trial waiver", "Waiver of Jury Trial")).toBe(true);
    expect(matches("waiver jury", "Waiver of Jury Trial")).toBe(true);
    expect(matches("waiver of jury trial", "Jury Trial Waiver")).toBe(true);
    expect(matches("jury", "Damages for Injury to Goods")).toBe(false);
    expect(matches("jury", "Wilful and Malicious Injury to Property")).toBe(
      false
    );
  });

  test("supports prefix wildcards, exact phrases, proximity, OR, and NOT/- exclusions", () => {
    expect(matches("arbitrat*", "Compulsory Arbitration Clauses")).toBe(true);
    expect(matches("arbitrat*", "Arbitrator Immunity")).toBe(true);
    expect(
      matches('"waiver of jury"', "Contractual Waiver of Jury Trial")
    ).toBe(true);
    expect(
      matches('"waiver of jury"', "Contractual Waiver of Civil Jury Trial")
    ).toBe(false);
    expect(
      matches("waiver NEAR2 jury", "Contractual Waiver of Civil Jury Trial")
    ).toBe(true);
    expect(
      matches('"waiver jury"~2', "Contractual Waiver of Civil Jury Trial")
    ).toBe(true);
    expect(matches("estoppel OR laches", "Doctrine of Laches")).toBe(true);
    expect(
      matches("fraud -criminal", "Civil Fraud and Misrepresentation")
    ).toBe(true);
    expect(matches("fraud -criminal", "Criminal Wire Fraud")).toBe(false);
    expect(matches("fraud NOT criminal", "Criminal Wire Fraud")).toBe(false);
  });

  test("handles NFD combining marks, soft hyphens, chained NEAR, exact NEAR0, and parenthesized NOT (A OR B)", () => {
    expect(tokenize("re\u0301sume\u0301 negli\u00ADgence")).toEqual([
      "resume",
      "negligence",
    ]);
    // NEAR0 requires adjacent tokens (0 intervening words).
    expect(matches("best NEAR0 evidence", "best evidence rule")).toBe(true);
    expect(matches("best NEAR0 evidence", "best written evidence")).toBe(false);
    // Chained NEAR3 matches when all 3 words fit within the window.
    expect(
      matches(
        "waiver NEAR2 jury NEAR2 trial",
        "contractual waiver of civil jury trial"
      )
    ).toBe(true);
    expect(
      matches("waiver NEAR0 jury NEAR0 trial", "waiver of jury and civil trial")
    ).toBe(false);
    // Parenthesized NOT (A OR B) excludes both A and B rather than matching B positively.
    expect(matches("lease NOT (residential OR farm)", "Commercial Lease")).toBe(
      true
    );
    expect(
      matches("lease NOT (residential OR farm)", "Residential Lease")
    ).toBe(false);
    expect(matches("lease NOT (residential OR farm)", "Farm Lease")).toBe(
      false
    );
    expect(matches("lease NOT (residential OR farm)", "Farm Subsidy")).toBe(
      false
    );
  });
});
