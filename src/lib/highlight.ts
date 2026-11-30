/**
 * Scanner-based post-search reader highlighter — ported from
 * `librejustice/packages/lj-textsearch/src/highlight.rs`.
 *
 * Scans text identically to `TOKEN_SOURCE`, finds disjoint UTF-16 offset ranges
 * matching a query's words, `prefix*` wildcards, stopword-slotted `"phrases"`,
 * and `NEAR<n>` / `"..."~<n>` proximity windows, while ignoring `NOT` / `-`
 * excluded terms and groups.
 */

import { foldChars } from "./fold";
import { isStopword } from "./textsearch";

export interface TextSpan {
  end: number;
  folded: string;
  start: number;
}

type HighlightTerm =
  | { kind: "near"; slop: number; words: string[] }
  | { kind: "phrase"; slots: (string | null)[] }
  | { kind: "prefix"; prefix: string }
  | { kind: "word"; word: string };

export interface Highlight {
  terms: HighlightTerm[];
}

const ALNUM_RE = /[\p{L}\p{N}]/u,
  WORD_CHAR_RE = /[\p{L}\p{N}\p{Mn}]/u;

function isWordCodeUnit(ch: string): boolean {
  return ch === "-" || ch === "\u00AD" || WORD_CHAR_RE.test(ch);
}

function isDigit(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 48 && code <= 57;
}

function numberEnd(text: string, start: number): number | null {
  const digitsFrom = (from: number): number => {
    let idx = from;
    while (idx < text.length && isDigit(text[idx] ?? "")) {
      idx += 1;
    }
    return idx;
  };
  let end = digitsFrom(start),
    groups = 0;
  if (end === start) {
    return null;
  }
  while (
    (text[end] === "." || text[end] === "/" || text[end] === "-") &&
    isDigit(text[end + 1] ?? "")
  ) {
    end = digitsFrom(end + 1);
    groups += 1;
  }
  return groups > 0 ? end : null;
}

/** Scan `text` into `{start, end, folded}` UTF-16 token spans, matching `tokensRaw`. */
export function scanTokens(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const code = text.codePointAt(cursor) ?? 0,
      // oxlint-disable-next-line eslint/sort-vars -- ch depends on code
      ch = String.fromCodePoint(code),
      step = ch.length;
    if (!isWordCodeUnit(ch)) {
      cursor += step;
      continue;
    }
    let end = numberEnd(text, cursor);
    if (end === null) {
      end = cursor + step;
      while (end < text.length) {
        const nextCp = text.codePointAt(end) ?? 0,
          // oxlint-disable-next-line eslint/sort-vars -- nextCh depends on nextCp
          nextCh = String.fromCodePoint(nextCp);
        if (!isWordCodeUnit(nextCh)) {
          break;
        }
        end += nextCh.length;
      }
    }
    // oxlint-disable-next-line eslint/one-var -- raw read after token bounds are finalized
    const raw = text.slice(cursor, end);
    if (ALNUM_RE.test(raw)) {
      spans.push({
        end,
        folded: foldChars(raw),
        start: cursor,
      });
    }
    cursor = end;
  }
  return spans;
}

interface Item {
  kind: "bare" | "phrase";
  slop?: number;
  text: string;
}

function lex(query: string): Item[] {
  const items: Item[] = [];
  let idx = 0;
  while (idx < query.length) {
    const ch = query[idx] ?? "";
    if (/\s/u.test(ch)) {
      idx += 1;
    } else if (ch === '"') {
      const close = query.indexOf('"', idx + 1),
        end = close === -1 ? query.length : close,
        phrase = query.slice(idx + 1, end);
      idx = end + 1;
      let slop: number | undefined;
      if (query[idx] === "~") {
        let digitsEnd = idx + 1;
        while (digitsEnd < query.length && isDigit(query[digitsEnd] ?? "")) {
          digitsEnd += 1;
        }
        if (digitsEnd > idx + 1) {
          slop = Number(query.slice(idx + 1, digitsEnd));
          idx = digitsEnd;
        }
      }
      items.push({ kind: "phrase", slop, text: phrase });
    } else {
      let end = idx;
      while (end < query.length && !/[\s"]/u.test(query[end] ?? "")) {
        end += 1;
      }
      items.push({ kind: "bare", text: query.slice(idx, end) });
      idx = end;
    }
  }
  return items;
}

function countChar(text: string, target: string): number {
  let count = 0;
  for (const ch of text) {
    if (ch === target) {
      count += 1;
    }
  }
  return count;
}

function skipOperand(items: readonly Item[], start: number): number {
  let depth = 0,
    idx = start;
  while (idx < items.length) {
    const item = items[idx];
    idx += 1;
    if (item?.kind === "bare") {
      depth += countChar(item.text, "(") - countChar(item.text, ")");
    }
    if (depth <= 0) {
      break;
    }
  }
  return idx;
}

function foldedWords(text: string): string[] {
  return scanTokens(text)
    .map((t) => t.folded)
    .filter((f) => ALNUM_RE.test(f));
}

function slotsTerm(toks: string[], slop?: number): HighlightTerm | null {
  const slots: (string | null)[] = toks.map((t) => (isStopword(t) ? null : t));
  while (slots.length > 0 && slots.at(-1) === null) {
    slots.pop();
  }
  while (slots.length > 0 && slots[0] === null) {
    slots.shift();
  }
  if (slots.length === 0) {
    return null;
  }
  if (slots.length === 1) {
    return slots[0] ? { kind: "word", word: slots[0] } : null;
  }
  if (slop !== undefined) {
    return {
      kind: "near",
      slop,
      words: slots.filter((s): s is string => s !== null),
    };
  }
  return { kind: "phrase", slots };
}

function bareTerm(raw: string): HighlightTerm | null {
  const clean = raw.replace(/^[+(]+/u, "").replace(/\)+$/u, ""),
    isPrefix = clean.endsWith("*") && clean.length > 1,
    toks = foldedWords(isPrefix ? clean.slice(0, -1) : clean);
  if (isPrefix) {
    const last = toks.at(-1);
    return last ? { kind: "prefix", prefix: last } : null;
  }
  return slotsTerm(toks);
}

function proxSlop(word: string): number | null {
  let rest = "";
  if (word.startsWith("NEAR")) {
    rest = word.slice(4);
  } else if (word.startsWith("PROCHE")) {
    rest = word.slice(6);
  }
  if (!rest || ![...rest].every(isDigit)) {
    return null;
  }
  return Number(rest);
}

function wordsOf(term: HighlightTerm): string[] {
  if (term.kind === "word") {
    return [term.word];
  }
  if (term.kind === "prefix") {
    return [term.prefix];
  }
  if (term.kind === "near") {
    return term.words;
  }
  return term.slots.filter((s): s is string => s !== null);
}

type Unit =
  | { kind: "gap" }
  | { kind: "near"; slop: number }
  | { kind: "term"; term: HighlightTerm };

function toUnits(items: readonly Item[]): Unit[] {
  const units: Unit[] = [];
  let idx = 0;
  while (idx < items.length) {
    const item = items[idx];
    idx += 1;
    if (!item) {
      continue;
    }
    if (item.kind === "phrase") {
      const term = slotsTerm(foldedWords(item.text), item.slop);
      units.push(term ? { kind: "term", term } : { kind: "gap" });
    } else if (["AND", "ET", "OR", "OU"].includes(item.text)) {
      units.push({ kind: "gap" });
    } else if (item.text === "NOT" || item.text === "SAUF") {
      idx = skipOperand(items, idx);
      units.push({ kind: "gap" });
    } else if (item.text.length > 1 && item.text.startsWith("-")) {
      idx = skipOperand(items, idx - 1);
      units.push({ kind: "gap" });
    } else {
      const slop = proxSlop(item.text);
      if (slop === null) {
        const term = bareTerm(item.text);
        units.push(term ? { kind: "term", term } : { kind: "gap" });
      } else {
        units.push({ kind: "near", slop });
      }
    }
  }
  return units;
}

/** Parse a search query into highlightable terms. */
export function parseHighlight(query: string): Highlight {
  const terms: HighlightTerm[] = [],
    units = toUnits(lex(query));
  let idx = 0;
  while (idx < units.length) {
    const current = units[idx];
    if (current?.kind === "term") {
      let maxSlop = 0,
        words: string[] | null = null;
      while (
        units[idx + 1]?.kind === "near" &&
        units[idx + 2]?.kind === "term"
      ) {
        const nearUnit = units[idx + 1] as { kind: "near"; slop: number },
          nextUnit = units[idx + 2] as { kind: "term"; term: HighlightTerm };
        words ??= [...wordsOf(current.term)];
        words.push(...wordsOf(nextUnit.term));
        maxSlop = Math.max(maxSlop, nearUnit.slop);
        idx += 2;
      }
      terms.push(words ? { kind: "near", slop: maxSlop, words } : current.term);
    }
    idx += 1;
  }
  return { terms };
}

function matchNearRanges(
  term: { kind: "near"; slop: number; words: string[] },
  toks: readonly TextSpan[]
): [number, number][] {
  const at = term.words.map((word) =>
      toks
        .map((tok, idx) => (tok.folded === word ? idx : -1))
        .filter((idx) => idx >= 0)
    ),
    maxSpan = term.slop + term.words.length - 1,
    out: [number, number][] = [];
  if (at.some((list) => list.length === 0)) {
    return out;
  }
  // Collect all valid windows [minPos, minPos + maxSpan] containing every word.
  // oxlint-disable-next-line eslint/one-var -- computed after empty-word guard
  const windows: [number, number][] = [];
  for (const list of at) {
    for (const minPos of list) {
      const limit = minPos + maxSpan;
      if (at.every((other) => other.some((q) => q >= minPos && q <= limit))) {
        windows.push([minPos, limit]);
      }
    }
  }
  for (const list of at) {
    for (const pos of list) {
      if (windows.some(([lo, hi]) => pos >= lo && pos <= hi) && toks[pos]) {
        out.push([toks[pos].start, toks[pos].end]);
      }
    }
  }
  return out;
}

function matchTermRanges(
  term: HighlightTerm,
  toks: readonly TextSpan[]
): [number, number][] {
  if (term.kind === "near") {
    return matchNearRanges(term, toks);
  }
  const out: [number, number][] = [];
  if (term.kind === "word") {
    for (const tok of toks) {
      if (tok.folded === term.word) {
        out.push([tok.start, tok.end]);
      }
    }
    return out;
  }
  if (term.kind === "prefix") {
    for (const tok of toks) {
      if (tok.folded.startsWith(term.prefix)) {
        out.push([tok.start, tok.end]);
      }
    }
    return out;
  }
  // oxlint-disable-next-line eslint/one-var -- narrowed to phrase only after early returns
  const len = term.slots.length;
  for (let idx = 0; idx + len <= toks.length; idx += 1) {
    const ok = term.slots.every(
      (slot, offset) => slot === null || toks[idx + offset]?.folded === slot
    );
    if (ok) {
      const first = toks[idx],
        last = toks[idx + len - 1];
      if (first && last) {
        out.push([first.start, last.end]);
      }
    }
  }
  return out;
}

/** Sorted, merged `[start, end)` UTF-16 ranges matched by `highlight` in `text`. */
export function highlightMarks(
  highlight: Highlight,
  text: string
): [number, number][] {
  if (highlight.terms.length === 0 || !text) {
    return [];
  }
  const merged: [number, number][] = [],
    toks = scanTokens(text),
    // oxlint-disable-next-line eslint/sort-vars -- raw depends on toks
    raw = highlight.terms
      .flatMap((term) => matchTermRanges(term, toks))
      .toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [start, end] of raw) {
    const prev = merged.at(-1);
    if (prev && start < prev[1]) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}
