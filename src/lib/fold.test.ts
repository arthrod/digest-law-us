import { describe, expect, test } from "bun:test";

import { fold, foldChars, slug } from "./fold";

describe("fold", () => {
  test("folds accents, case, and ligatures to ASCII", () => {
    expect(fold("Cy-Près & Force Majeure")).toBe("cy-pres & force majeure");
    expect(fold("SŒUR Cœur ÆSOPE")).toBe("soeur coeur aesope");
    expect(fold("Straße \uFB01duciary \uFB02ow")).toBe(
      "strasse fiduciary flow"
    );
    expect(fold("Muñoz Ørsted Łódź Ÿves")).toBe("munoz orsted lodz yves");
  });

  test("strips soft hyphens, zero-width marks, and combining diacritics", () => {
    expect(fold("juris\u00ADdiction juris\u200Bdiction")).toBe(
      "jurisdiction jurisdiction"
    );
    expect(fold("re\u0301sume\u0301")).toBe("resume");
  });

  test("normalizes typographic quotes, dashes, and whitespace", () => {
    expect(fold("  plaintiff\u2019s\u00A0Rule\u201310b-5\n« claim » ")).toBe(
      'plaintiff\'s rule-10b-5 " claim "'
    );
    expect(foldChars("a\u00A0\u00A0b")).toBe("a  b");
  });

  test("slug joins ASCII alphanumeric runs", () => {
    expect(slug("Cœur d'Alène (Idaho)", "-")).toBe("coeur-d-alene-idaho");
    expect(slug("  Rule 10b–5: Insider Trading ", "_")).toBe(
      "rule_10b_5_insider_trading"
    );
  });
});
