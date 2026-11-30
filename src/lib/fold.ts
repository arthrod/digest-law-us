/**
 * Unified text folding for search keys, route/URN matching, and reader
 * highlighting — ported from `librejustice/packages/lj-fold`.
 *
 * Every comparison key passes through one fold: ASCII case, Latin-1 & Latin
 * Extended-A diacritics, typographic ligatures (`œ` → `oe`, `æ` → `ae`,
 * `ﬁ` → `fi`), smart quotes and dashes, soft hyphens, zero-width formatting
 * marks, and combining diacritics.
 */

const ASCII_CEIL = 128,
  COMBINING_END = 879,
  COMBINING_START = 768,
  DASH_END = 8213,
  DASH_START = 8208,
  /** Latin-1 Supplement and Latin Extended-A, U+00C0..U+017F (192 codepoints). */
  LATIN: readonly string[] = [
    "a",
    "a",
    "a",
    "a",
    "a",
    "a",
    "ae",
    "c",
    "e",
    "e",
    "e",
    "e",
    "i",
    "i",
    "i",
    "i",
    "d",
    "n",
    "o",
    "o",
    "o",
    "o",
    "o",
    "×",
    "o",
    "u",
    "u",
    "u",
    "u",
    "y",
    "th",
    "ss",
    "a",
    "a",
    "a",
    "a",
    "a",
    "a",
    "ae",
    "c",
    "e",
    "e",
    "e",
    "e",
    "i",
    "i",
    "i",
    "i",
    "d",
    "n",
    "o",
    "o",
    "o",
    "o",
    "o",
    "÷",
    "o",
    "u",
    "u",
    "u",
    "u",
    "y",
    "th",
    "y",
    "a",
    "a",
    "a",
    "a",
    "a",
    "a",
    "c",
    "c",
    "c",
    "c",
    "c",
    "c",
    "c",
    "c",
    "d",
    "d",
    "d",
    "d",
    "e",
    "e",
    "e",
    "e",
    "e",
    "e",
    "e",
    "e",
    "e",
    "e",
    "g",
    "g",
    "g",
    "g",
    "g",
    "g",
    "g",
    "g",
    "h",
    "h",
    "h",
    "h",
    "i",
    "i",
    "i",
    "i",
    "i",
    "i",
    "i",
    "i",
    "i",
    "i",
    "ij",
    "ij",
    "j",
    "j",
    "k",
    "k",
    "k",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "n",
    "n",
    "n",
    "n",
    "n",
    "n",
    "'n",
    "n",
    "n",
    "o",
    "o",
    "o",
    "o",
    "o",
    "o",
    "oe",
    "oe",
    "r",
    "r",
    "r",
    "r",
    "r",
    "r",
    "s",
    "s",
    "s",
    "s",
    "s",
    "s",
    "s",
    "s",
    "t",
    "t",
    "t",
    "t",
    "t",
    "t",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "u",
    "w",
    "w",
    "y",
    "y",
    "y",
    "z",
    "z",
    "z",
    "z",
    "z",
    "z",
    "s",
  ],
  LATIN_END = 383,
  LATIN_START = 192,
  LIGATURES: Readonly<Record<string, string>> = {
    "«": '"',
    "´": "'",
    "»": '"',
    "\u02BC": "'",
    "\u2018": "'",
    "\u2019": "'",
    "\u201C": '"',
    "\u201D": '"',
    "\u201E": '"',
    "−": "-",
    "\uFB00": "ff",
    "\uFB01": "fi",
    "\uFB02": "fl",
    "\uFB03": "ffi",
    "\uFB04": "ffl",
    "\uFB05": "st",
    "\uFB06": "st",
  },
  SOFT_HYPHEN = 173,
  WORD_JOINER = 8288,
  ZWNBSP = 65_279,
  ZW_BIDI_END = 8238,
  ZW_BIDI_START = 8234,
  ZW_END = 8207,
  ZW_START = 8203;

function isInvisible(code: number): boolean {
  return (
    code === SOFT_HYPHEN ||
    code === WORD_JOINER ||
    code === ZWNBSP ||
    (code >= ZW_START && code <= ZW_END) ||
    (code >= ZW_BIDI_START && code <= ZW_BIDI_END) ||
    (code >= COMBINING_START && code <= COMBINING_END)
  );
}

function foldAscii(code: number, ch: string): string {
  if ((code >= 9 && code <= 13) || code === 32) {
    return " ";
  }
  if (code >= 65 && code <= 90) {
    return String.fromCodePoint(code + 32);
  }
  return ch;
}

/** Fold one Unicode codepoint to 0..3 characters. */
export function foldChar(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (code < ASCII_CEIL) {
    return foldAscii(code, ch);
  }
  if (code >= LATIN_START && code <= LATIN_END) {
    return LATIN[code - LATIN_START] ?? ch.toLowerCase();
  }
  if (isInvisible(code)) {
    return "";
  }
  if (code >= DASH_START && code <= DASH_END) {
    return "-";
  }
  return LIGATURES[ch] ?? (/\s/u.test(ch) ? " " : ch.toLowerCase());
}

/** Fold character by character, preserving whitespace runs 1-for-1. */
export function foldChars(text: string): string {
  let out = "";
  for (const ch of text) {
    out += foldChar(ch);
  }
  return out;
}

/** Fold into a canonical comparison key: single spaces, trimmed edges. */
export function fold(text: string): string {
  let out = "";
  for (const ch of text) {
    for (const fc of foldChar(ch)) {
      if (fc === " ") {
        if (out.length > 0 && !out.endsWith(" ")) {
          out += " ";
        }
      } else {
        out += fc;
      }
    }
  }
  return out.endsWith(" ") ? out.slice(0, -1) : out;
}

function isAsciiAlnum(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 122);
}

/** Fold, then join runs of ASCII letters and digits with `sep`. */
export function slug(text: string, sep = "-"): string {
  let out = "";
  for (const ch of text) {
    for (const fc of foldChar(ch)) {
      if (isAsciiAlnum(fc)) {
        out += fc;
      } else if (out.length > 0 && !out.endsWith(sep)) {
        out += sep;
      }
    }
  }
  return out.endsWith(sep) ? out.slice(0, -sep.length) : out;
}
