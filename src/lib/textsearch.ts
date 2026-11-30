/**
 * Shared legal tokenizer and structured query parser — ported and adapted for
 * US legal English from `librejustice/packages/lj-textsearch` and
 * `librejustice/packages/lj-api/src/search/query.rs`.
 *
 * Keeps structured legal numbers and citations whole (`19-1392`, `42-1983`,
 * `2008/115`, `10b-5`), matches tokens on exact word boundaries (`jury` never
 * matches `injury`), and supports order-independent multi-word queries,
 * `"exact phrases"` (with internal stopword slots), `prefix*` wildcards,
 * `NEAR<n>` / `"..."~<n>` proximity, `OR` disjunctions, and `NOT` / `-term`
 * exclusions.
 */

import { foldChars } from "./fold";

/**
 * Leftmost-first alternation: compound legal numbers (`19-1392`, `2026/115`,
 * `3.000`) stay whole as one token; otherwise letters, digits, and internal
 * hyphens (`10b-5`, `non-compete`, `quasi-contract`) stay together.
 */
export const TOKEN_SOURCE = String.raw`\p{N}+(?:[./-]\p{N}+)+|[\p{L}\p{N}\p{Mn}\u00AD-]+`;

// oxlint-disable-next-line eslint/one-var -- private constants follow exported TOKEN_SOURCE
const ALNUM_RE = /[\p{L}\p{N}]/u,
  /**
   * English function words stripped in unquoted conjunctive matching and
   * wildcarded inside phrases. Legal negations (`no`, `not`, `without`, `non`)
   * and directional prepositions (`against`, `before`, `after`, `over`,
   * `between`) are deliberately NOT stopwords.
   */
  EN_STOPWORDS = new Set([
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "been",
    "being",
    "by",
    "for",
    "from",
    "in",
    "into",
    "is",
    "it",
    "its",
    "of",
    "on",
    "or",
    "s",
    "such",
    "that",
    "the",
    "their",
    "these",
    "this",
    "those",
    "to",
    "was",
    "were",
    "with",
  ]),
  PROX_RE = /^(?:NEAR|PROCHE)(?<slop>\d+)$/u,
  TOKEN_RE = new RegExp(TOKEN_SOURCE, "gu");

export type QueryAtom =
  | { kind: "near"; slop: number; words: string[] }
  | { kind: "phrase"; slots: (string | null)[] }
  | { kind: "prefix"; prefix: string }
  | { kind: "word"; word: string };

export interface QueryBranch {
  excluded: QueryAtom[];
  required: QueryAtom[];
}

export interface ParsedQuery {
  branches: QueryBranch[];
  positiveWords: string[];
}

export function isStopword(folded: string): boolean {
  return EN_STOPWORDS.has(folded);
}

/** Raw tokens without folding or lowercasing, cut identically to `tokenize`. */
export function tokensRaw(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(TOKEN_RE)) {
    const [raw] = match;
    if (ALNUM_RE.test(raw)) {
      out.push(raw);
    }
  }
  return out;
}

/** Folded tokens (ASCII-folded + lowercased), aligned 1-to-1 with `tokensRaw`. */
export function tokenize(text: string): string[] {
  return tokensRaw(text).map(foldChars);
}

/** Lowercased tokens without accent folding (for display surfaces). */
export function tokenizeLower(text: string): string[] {
  return tokensRaw(text).map((tok) => tok.toLowerCase());
}

/** Contiguous runs of non-stopword tokens of length >= `minLen`. */
export function contentChunks(
  tokens: readonly string[],
  minLen = 2
): string[][] {
  const chunks: string[][] = [];
  let run: string[] = [];
  for (const tok of tokens) {
    if (isStopword(tok)) {
      if (run.length >= minLen) {
        chunks.push(run);
      }
      run = [];
    } else {
      run.push(tok);
    }
  }
  if (run.length >= minLen) {
    chunks.push(run);
  }
  return chunks;
}

interface LexItem {
  kind: "bare" | "lparen" | "phrase" | "rparen";
  slop?: number;
  text: string;
}

function readQuoted(
  query: string,
  openQuote: number
): { item: LexItem; next: number } {
  const endQuote = query.indexOf('"', openQuote + 1),
    // oxlint-disable-next-line eslint/sort-vars -- close depends on endQuote
    close = endQuote === -1 ? query.length : endQuote,
    phrase = query.slice(openQuote + 1, close);
  let cursor = close + 1,
    slop: number | undefined;
  if (query[cursor] === "~") {
    const match = /^\d+/u.exec(query.slice(cursor + 1));
    if (match) {
      slop = Number(match[0]);
      cursor += 1 + match[0].length;
    }
  }
  return { item: { kind: "phrase", slop, text: phrase }, next: cursor };
}

function lexQuery(query: string): LexItem[] {
  const items: LexItem[] = [];
  let cursor = 0;
  while (cursor < query.length) {
    const ch = query[cursor] ?? "";
    if (/\s/u.test(ch)) {
      cursor += 1;
    } else if (ch === "(") {
      items.push({ kind: "lparen", text: "(" });
      cursor += 1;
    } else if (ch === ")") {
      items.push({ kind: "rparen", text: ")" });
      cursor += 1;
    } else if (ch === '"') {
      const { item, next } = readQuoted(query, cursor);
      items.push(item);
      cursor = next;
    } else {
      let end = cursor;
      while (end < query.length && !/[\s"()]/u.test(query[end] ?? "")) {
        end += 1;
      }
      items.push({ kind: "bare", text: query.slice(cursor, end) });
      cursor = end;
    }
  }
  return items;
}

function slotsAtom(
  toks: readonly string[],
  slop?: number,
  keepStopwords = false
): QueryAtom | null {
  const slots = toks.map((t) => (keepStopwords || !isStopword(t) ? t : null));
  while (slots.length > 0 && slots.at(-1) === null) {
    slots.pop();
  }
  while (slots.length > 0 && slots[0] === null) {
    slots.shift();
  }
  if (slots.length === 0) {
    return keepStopwords || toks.length === 0
      ? null
      : slotsAtom(toks, slop, true);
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

function bareAtom(raw: string, allowStopword: boolean): QueryAtom | null {
  const trimmed = raw.replace(/^[+(]+/u, "").replace(/\)+$/u, ""),
    // oxlint-disable-next-line eslint/sort-vars -- isPrefix depends on trimmed
    isPrefix = trimmed.endsWith("*") && trimmed.length > 1,
    // oxlint-disable-next-line eslint/sort-vars -- toks depends on isPrefix
    toks = tokenize(isPrefix ? trimmed.slice(0, -1) : trimmed);
  if (toks.length === 0) {
    return null;
  }
  if (isPrefix) {
    const last = toks.at(-1);
    return last ? { kind: "prefix", prefix: last } : null;
  }
  if (toks.length === 1) {
    const [only] = toks;
    if (!only || (!allowStopword && isStopword(only))) {
      return null;
    }
    return { kind: "word", word: only };
  }
  return slotsAtom(toks, undefined, allowStopword);
}

function itemToAtom(item: LexItem, allowStopword: boolean): QueryAtom | null {
  if (item.kind === "lparen" || item.kind === "rparen") {
    return null;
  }
  if (item.kind === "phrase") {
    return slotsAtom(tokenize(item.text), item.slop);
  }
  return bareAtom(item.text, allowStopword);
}

function atomWords(atom: QueryAtom): string[] {
  if (atom.kind === "word") {
    return [atom.word];
  }
  if (atom.kind === "prefix") {
    return [atom.prefix];
  }
  if (atom.kind === "near") {
    return atom.words;
  }
  return atom.slots.filter((s): s is string => s !== null);
}

/** Positive words required by a single `OR` branch (for branch-aware ranking). */
export function branchPositiveWords(branch: QueryBranch): string[] {
  return [...new Set(branch.required.flatMap(atomWords))];
}

function proximitySlop(text: string): number | null {
  const match = PROX_RE.exec(text);
  return match?.groups?.slop ? Number(match.groups.slop) : null;
}

function hasNonStopwordBare(items: readonly LexItem[]): boolean {
  for (const item of items) {
    if (item.kind === "phrase") {
      return true;
    }
    if (
      item.kind === "bare" &&
      !["AND", "ET", "NOT", "OR", "OU", "SAUF"].includes(item.text) &&
      !item.text.startsWith("-") &&
      proximitySlop(item.text) === null &&
      tokenize(item.text).some((t) => !isStopword(t))
    ) {
      return true;
    }
  }
  return false;
}

function parseBranch(
  items: readonly LexItem[],
  allowStopwords: boolean
): QueryBranch {
  const excluded: QueryAtom[] = [],
    required: QueryAtom[] = [];
  let index = 0,
    negateNext = false;
  while (index < items.length) {
    const current = items[index];
    index += 1;
    if (!current || current.kind === "rparen") {
      continue;
    }
    if (current.kind === "lparen") {
      if (negateNext) {
        negateNext = false;
        let depth = 1;
        while (index < items.length && depth > 0) {
          const inner = items[index];
          index += 1;
          if (!inner) {
            continue;
          }
          if (inner.kind === "lparen") {
            depth += 1;
            continue;
          }
          if (inner.kind === "rparen") {
            depth -= 1;
            continue;
          }
          if (
            inner.kind === "bare" &&
            ["AND", "ET", "NOT", "OR", "OU", "SAUF"].includes(inner.text)
          ) {
            continue;
          }
          // oxlint-disable-next-line eslint/one-var -- computed after early-continue guards
          const negAtom = itemToAtom(inner, true);
          if (negAtom) {
            excluded.push(negAtom);
          }
        }
      }
      continue;
    }
    if (
      current.kind === "bare" &&
      (current.text === "AND" ||
        current.text === "ET" ||
        current.text === "OR" ||
        current.text === "OU")
    ) {
      continue;
    }
    if (
      current.kind === "bare" &&
      (current.text === "NOT" || current.text === "SAUF")
    ) {
      negateNext = true;
      continue;
    }
    // oxlint-disable-next-line eslint/one-var -- evaluated after operator guards
    const minus =
        current.kind === "bare" &&
        current.text.length > 1 &&
        current.text.startsWith("-"),
      negated = negateNext || minus,
      // oxlint-disable-next-line eslint/sort-vars -- atom depends on minus and negated
      atom =
        current.kind === "phrase"
          ? slotsAtom(tokenize(current.text), current.slop)
          : bareAtom(
              minus ? current.text.slice(1) : current.text,
              allowStopwords || negated
            );
    negateNext = false;
    if (!atom) {
      continue;
    }
    if (negated) {
      excluded.push(atom);
      continue;
    }
    let maxSlop = 0,
      nearWords: string[] | null = null;
    while (index + 1 < items.length) {
      const nextItem = items[index],
        slop = nextItem?.kind === "bare" ? proximitySlop(nextItem.text) : null,
        // oxlint-disable-next-line eslint/sort-vars -- rightItem depends on slop
        rightItem = slop === null ? undefined : items[index + 1],
        // oxlint-disable-next-line eslint/sort-vars -- rightAtom depends on rightItem
        rightAtom = rightItem ? itemToAtom(rightItem, true) : null;
      if (slop === null || !rightAtom) {
        break;
      }
      nearWords ??= [...atomWords(atom)];
      nearWords.push(...atomWords(rightAtom));
      maxSlop = Math.max(maxSlop, slop);
      index += 2;
    }
    required.push(
      nearWords ? { kind: "near", slop: maxSlop, words: nearWords } : atom
    );
  }
  return { excluded, required };
}

/** Parse a user/agent search string into disjunctive `OR` branches. */
export function parseQuery(query: string): ParsedQuery {
  const items = lexQuery(query);
  if (items.length === 0) {
    return { branches: [], positiveWords: [] };
  }
  // oxlint-disable-next-line eslint/one-var -- groups populated after empty check
  const allowStopwords = !hasNonStopwordBare(items),
    groups: LexItem[][] = [[]];
  let depth = 0;
  for (const item of items) {
    if (item.kind === "lparen") {
      depth += 1;
      groups.at(-1)?.push(item);
    } else if (item.kind === "rparen") {
      depth = Math.max(0, depth - 1);
      groups.at(-1)?.push(item);
    } else if (
      depth === 0 &&
      item.kind === "bare" &&
      (item.text === "OR" || item.text === "OU")
    ) {
      groups.push([]);
    } else {
      groups.at(-1)?.push(item);
    }
  }
  // oxlint-disable-next-line eslint/one-var -- branches built after loop
  const branches = groups
      .map((group) => parseBranch(group, allowStopwords))
      .filter((b) => b.required.length > 0 || b.excluded.length > 0),
    positiveWords = [...new Set(branches.flatMap(branchPositiveWords))];
  return { branches, positiveWords };
}

export function atomMatchesTokens(
  atom: QueryAtom,
  tokens: readonly string[]
): boolean {
  if (atom.kind === "word") {
    return tokens.includes(atom.word);
  }
  if (atom.kind === "prefix") {
    return tokens.some((tok) => tok.startsWith(atom.prefix));
  }
  if (atom.kind === "phrase") {
    const len = atom.slots.length;
    for (let start = 0; start + len <= tokens.length; start += 1) {
      if (
        atom.slots.every(
          (slot, offset) => slot === null || tokens[start + offset] === slot
        )
      ) {
        return true;
      }
    }
    return false;
  }
  const maxSpan = atom.slop + atom.words.length - 1,
    positions = atom.words.map((word) => {
      const indices: number[] = [];
      for (let idx = 0; idx < tokens.length; idx += 1) {
        if (tokens[idx] === word) {
          indices.push(idx);
        }
      }
      return indices;
    });
  if (positions.some((list) => list.length === 0)) {
    return false;
  }
  // A tuple (p_0..p_{k-1}) satisfies max(p) - min(p) <= maxSpan iff every word
  // appears inside [minPos, minPos + maxSpan] for some minPos in positions.
  for (const list of positions) {
    for (const minPos of list) {
      const limit = minPos + maxSpan;
      if (
        positions.every((other) =>
          other.some((pos) => pos >= minPos && pos <= limit)
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/** True when `tokens` satisfy a single `QueryBranch`. */
export function branchMatchesTokens(
  branch: QueryBranch,
  tokens: readonly string[]
): boolean {
  return (
    branch.required.length > 0 &&
    branch.required.every((atom) => atomMatchesTokens(atom, tokens)) &&
    branch.excluded.every((atom) => !atomMatchesTokens(atom, tokens))
  );
}

/** True when `tokens` satisfy at least one `OR` branch of `parsed`. */
export function matchesParsedQuery(
  parsed: ParsedQuery,
  tokens: readonly string[]
): boolean {
  if (parsed.branches.length === 0) {
    return false;
  }
  return parsed.branches.some((branch) => branchMatchesTokens(branch, tokens));
}
