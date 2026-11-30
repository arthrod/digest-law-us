/**
 * Portable string-aware JSONC parser (line comments, block comments, and
 * trailing commas). Works identically across Node, Workerd, and Bun 1.2+
 * without relying on runtime-specific `Bun.JSONC`.
 */

function stripComments(text: string): string {
  let inString = false,
    index = 0,
    out = "";
  while (index < text.length) {
    const ch = text[index] ?? "",
      next = text[index + 1] ?? "";
    if (inString) {
      out += ch === "\\" ? ch + next : ch;
      inString = ch === '"' ? false : inString;
      index += ch === "\\" ? 2 : 1;
    } else if (ch === '"') {
      inString = true;
      out += ch;
      index += 1;
    } else if (ch === "/" && next === "/") {
      const nl = text.indexOf("\n", index + 2);
      index = nl === -1 ? text.length : nl;
    } else if (ch === "/" && next === "*") {
      const close = text.indexOf("*/", index + 2);
      index = close === -1 ? text.length : close + 2;
    } else {
      out += ch;
      index += 1;
    }
  }
  return out;
}

function isTrailingComma(text: string, commaIndex: number): boolean {
  for (let index = commaIndex + 1; index < text.length; index += 1) {
    const ch = text[index] ?? "";
    if (!/\s/u.test(ch)) {
      return ch === "}" || ch === "]";
    }
  }
  return false;
}

function stripTrailingCommas(text: string): string {
  let clean = "",
    inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index] ?? "";
    if (inString) {
      clean += ch === "\\" ? ch + (text[index + 1] ?? "") : ch;
      inString = ch === '"' ? false : inString;
      index += ch === "\\" ? 1 : 0;
    } else if (ch === '"') {
      inString = true;
      clean += ch;
    } else if (ch !== "," || !isTrailingComma(text, index)) {
      clean += ch;
    }
  }
  return clean;
}

export function parseJsonc<T = Record<string, unknown>>(text: string): T {
  return JSON.parse(stripTrailingCommas(stripComments(text))) as T;
}
