/**
 * Post-search reader highlighter for digest, retained-source, audit, and
 * authority-index pages.
 *
 * Activated only when `?highlight=<query>` is present or the reader navigated
 * from same-origin `/search/?q=<query>`. Never touches `innerHTML`: text nodes
 * are sliced via `DocumentFragment` + `<mark class="ald-search-hit">`, and a
 * quiet `no-print` strip lets the reader step through or clear matches.
 */

import {
  computeBlockNodeSlices,
  MAX_READER_MARKS,
  resolveHighlightQuery,
} from "@/lib/reader-highlight";
import { withHighlightParam } from "@/lib/search-client";

const BLOCK_SELECTOR =
    "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dd, dt, figcaption",
  SKIP_ANCESTOR =
    "code, pre, script, style, mark, .sr-only, [data-pagefind-ignore]";

function unwrapMarks(article: HTMLElement): void {
  for (const mark of article.querySelectorAll<HTMLElement>(
    "mark.ald-search-hit"
  )) {
    const parent = mark.parentNode;
    mark.replaceWith(document.createTextNode(mark.textContent ?? ""));
    parent?.normalize();
  }
}

function isSkippedInsideArticle(
  el: Element | null,
  article: HTMLElement
): boolean {
  let cursor: Element | null = el;
  while (cursor && cursor !== article) {
    if (cursor.matches(SKIP_ANCESTOR)) {
      return true;
    }
    cursor = cursor.parentElement;
  }
  return false;
}

function collectBlockGroups(article: HTMLElement): Map<Element, Text[]> {
  const groups = new Map<Element, Text[]>(),
    walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text,
      // oxlint-disable-next-line eslint/sort-vars -- parent reads textNode (TDZ)
      parent = textNode.parentElement;
    if (
      parent &&
      textNode.data.length > 0 &&
      !isSkippedInsideArticle(parent, article)
    ) {
      const block = parent.closest(BLOCK_SELECTOR) ?? article,
        list = groups.get(block);
      if (list) {
        list.push(textNode);
      } else {
        groups.set(block, [textNode]);
      }
    }
    current = walker.nextNode();
  }
  return groups;
}

function decorateCompanionLinks(query: string): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    "#retained-sources a[href], main a[href*='/sources/'], main a[href$='/audit/'], main a[href$='/caselaw/'], main a[href$='/statutory/']"
  )) {
    const rawHref = link.getAttribute("href");
    if (rawHref) {
      link.setAttribute(
        "href",
        withHighlightParam(rawHref, query, window.location.origin)
      );
    }
  }
}

function applyNodeSlices(
  textNode: Text,
  slices: { end: number; markIndex: number; start: number }[]
): HTMLElement[] {
  const created: HTMLElement[] = [],
    frag = document.createDocumentFragment(),
    raw = textNode.data;
  let cursor = 0;
  for (const slice of slices) {
    if (slice.start > cursor) {
      frag.append(document.createTextNode(raw.slice(cursor, slice.start)));
    }
    const mark = document.createElement("mark");
    mark.className = "ald-search-hit";
    mark.dataset.hitGroup = String(slice.markIndex);
    mark.textContent = raw.slice(slice.start, slice.end);
    frag.append(mark);
    created.push(mark);
    cursor = slice.end;
  }
  if (cursor < raw.length) {
    frag.append(document.createTextNode(raw.slice(cursor)));
  }
  textNode.replaceWith(frag);
  return created;
}

function buildToolbar(
  query: string,
  groups: HTMLElement[][],
  onClear: () => void
): HTMLElement {
  const bar = document.createElement("div"),
    btnClass =
      "border-hairline hover:border-ink rounded-[2px] border bg-surface px-2 py-0.5 text-ink",
    clearBtn = document.createElement("button"),
    counter = document.createElement("span"),
    label = document.createElement("span"),
    nextBtn = document.createElement("button"),
    prevBtn = document.createElement("button"),
    reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches,
    spacer = document.createElement("span"),
    total = groups.length;
  let activeIdx = 0;

  // oxlint-disable-next-line eslint/one-var -- setActive mutates activeIdx declared in let above
  const setActive = (next: number, scroll: boolean): void => {
    for (const el of groups[activeIdx] ?? []) {
      delete el.dataset.active;
    }
    activeIdx = ((next % total) + total) % total;
    const currentGroup = groups[activeIdx] ?? [];
    for (const el of currentGroup) {
      el.dataset.active = "true";
    }
    counter.textContent = `${activeIdx + 1} / ${total}`;
    if (scroll && currentGroup[0]) {
      currentGroup[0].scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "center",
      });
    }
  };

  bar.id = "ald-highlight-bar";
  bar.className =
    "ald-meta bg-field border-hairline no-print mb-5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-[2px] border px-3.5 py-2";
  bar.setAttribute("aria-label", "Search match navigation");
  bar.setAttribute("role", "region");

  label.textContent = `Highlighted ${total} ${total === 1 ? "match" : "matches"} for “${query}”`;
  spacer.className = "flex-1";
  counter.className = "text-ink-muted tabular-nums";

  prevBtn.type = "button";
  prevBtn.className = btnClass;
  prevBtn.textContent = "↑ Prev";
  prevBtn.setAttribute("aria-label", "Previous highlighted match");
  prevBtn.addEventListener("click", () => setActive(activeIdx - 1, true));

  nextBtn.type = "button";
  nextBtn.className = btnClass;
  nextBtn.textContent = "↓ Next";
  nextBtn.setAttribute("aria-label", "Next highlighted match");
  nextBtn.addEventListener("click", () => setActive(activeIdx + 1, true));

  clearBtn.type = "button";
  clearBtn.className = btnClass;
  clearBtn.textContent = "Clear";
  clearBtn.addEventListener("click", onClear);

  bar.append(label, spacer, counter, prevBtn, nextBtn, clearBtn);
  setActive(0, !window.location.hash);
  return bar;
}

function mountReaderHighlight(): void {
  document.querySelector("#ald-highlight-bar")?.remove();
  const article = document.querySelector<HTMLElement>("article.ald-prose");
  if (!article) {
    return;
  }
  unwrapMarks(article);

  // oxlint-disable-next-line eslint/one-var -- query resolved after article check
  const query = resolveHighlightQuery(
    window.location.href,
    document.referrer ?? ""
  );
  if (!query) {
    return;
  }

  // oxlint-disable-next-line eslint/one-var -- blockGroups collected after non-empty query guard
  const blockGroups = collectBlockGroups(article),
    groupedMarks = new Map<number, HTMLElement[]>();
  let totalMarks = 0;

  for (const nodes of blockGroups.values()) {
    if (totalMarks >= MAX_READER_MARKS) {
      break;
    }
    const { byNode, marksAdded } = computeBlockNodeSlices(
      nodes.map((n) => n.data),
      query,
      MAX_READER_MARKS - totalMarks,
      totalMarks
    );
    if (marksAdded === 0) {
      continue;
    }
    for (const [nodeIndex, slices] of byNode.entries()) {
      const targetNode = nodes[nodeIndex];
      if (!targetNode) {
        continue;
      }
      for (const mark of applyNodeSlices(targetNode, slices)) {
        const groupId = Number(mark.dataset.hitGroup ?? "0"),
          // oxlint-disable-next-line eslint/sort-vars -- existing reads groupId (TDZ)
          existing = groupedMarks.get(groupId);
        if (existing) {
          existing.push(mark);
        } else {
          groupedMarks.set(groupId, [mark]);
        }
      }
    }
    totalMarks += marksAdded;
  }

  decorateCompanionLinks(query);
  if (groupedMarks.size === 0) {
    return;
  }

  // oxlint-disable-next-line eslint/one-var -- orderedGroups built after empty-match guard
  const clear = (): void => {
      document.querySelector("#ald-highlight-bar")?.remove();
      unwrapMarks(article);
      const url = new URL(window.location.href);
      if (url.searchParams.has("highlight")) {
        url.searchParams.delete("highlight");
        history.replaceState(
          history.state,
          "",
          `${url.pathname}${url.search}${url.hash}`
        );
      }
    },
    orderedGroups = [...groupedMarks.entries()]
      .toSorted((a, b) => a[0] - b[0])
      .map(([, els]) => els),
    // oxlint-disable-next-line eslint/sort-vars -- bar reads clear and orderedGroups (TDZ)
    bar = buildToolbar(query, orderedGroups, clear);

  article.before(bar);
}

document.addEventListener("astro:page-load", mountReaderHighlight);
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountReaderHighlight, {
    once: true,
  });
} else {
  mountReaderHighlight();
}
