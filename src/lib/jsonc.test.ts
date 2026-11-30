import { describe, expect, test } from "bun:test";

import { parseJsonc } from "./jsonc";

describe("parseJsonc", () => {
  test("strips line comments, block comments, and trailing commas", () => {
    const parsed = parseJsonc<{ a: number; list: string[] }>(`
      // Leading comment
      {
        "a": 1, /* inline comment */
        "list": [
          "one",
          "two", // trailing comma next
        ],
      }
    `);
    expect(parsed).toEqual({ a: 1, list: ["one", "two"] });
  });

  test("preserves comment markers, escaped quotes, and commas inside strings", () => {
    const parsed = parseJsonc<{ note: string; url: string }>(`{
      "url": "https://digest.law/a/*b*/",
      "note": "quote \\" // not a comment, [trailing,]",
    }`);
    expect(parsed).toEqual({
      note: 'quote " // not a comment, [trailing,]',
      url: "https://digest.law/a/*b*/",
    });
  });
});
