/**
 * Search page controller (`/search/`):
 * - Mounts Pagefind UI when `/pagefind/pagefind-entry.json` is available, or
 *   falls back cleanly to an inline search box when running without a built
 *   Pagefind index.
 * - Syncs `?q=` across initial load, View Transitions (`transition:persist`),
 *   and browser Back/Forward (`popstate`), keeping `document.title` truthful.
 * - Queries `/mcp` (`get_concept` for pasted IDs/IRIs/URNs, `search_concepts`
 *   otherwise) with debounce + `AbortController` to show ranked doctrinal
 *   concept matches right below the search input.
 * - Implements `↑` / `↓` / `Enter` (`↵ open`) keyboard navigation across
 *   concept matches and Pagefind results, appending `?highlight=<query>` so
 *   opened digests/sources highlight matched spans in the reader.
 */

import {
  areaLabelFromRoute,
  detectConceptLookup,
  normalizeMcpConcept,
  normalizeMcpSearchPayload,
  withHighlightParam,
} from "@/lib/search-client";
import type { McpConceptHit } from "@/lib/search-client";

interface PagefindController {
  triggerSearch: (term: string) => void;
}

const BASE_TITLE = "Search — American Legal Digest",
  DEBOUNCE_MS = 130;

let activeAbort: AbortController | null = null,
  activeQuery = "",
  booting: Promise<void> | null = null,
  debounceTimer: ReturnType<typeof setTimeout> | null = null,
  kbIndex = -1,
  listenersBound = false,
  pagefindApi: PagefindController | null = null;

function setPageTitle(query: string): void {
  const trimmed = query.trim();
  document.title = trimmed ? `${trimmed} — ${BASE_TITLE}` : BASE_TITLE;
}

function syncUrlParam(query: string): void {
  const trimmed = query.trim(),
    url = new URL(window.location.href);
  if (trimmed) {
    url.searchParams.set("q", trimmed);
  } else {
    url.searchParams.delete("q");
  }
  history.replaceState(
    history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`
  );
  setPageTitle(trimmed);
}

function clearKeyboardSelection(): void {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-kb-selected]"
  )) {
    delete el.dataset.kbSelected;
  }
}

function getSelectableItems(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      "#concept-matches [data-result-item], #pagefind-search .pagefind-ui__result"
    ),
  ].filter((el) => el.offsetParent !== null);
}

function primaryLinkOf(item: HTMLElement): HTMLAnchorElement | null {
  return item.querySelector<HTMLAnchorElement>(
    "a.ald-result-primary, .pagefind-ui__result-title a, a[href]"
  );
}

async function callMcpTool(
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  const res = await fetch("/mcp", {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: args, name },
    }),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    method: "POST",
    signal,
  });
  if (!res.ok) {
    return null;
  }
  // oxlint-disable-next-line eslint/one-var -- parsed after res.ok check
  const rpc = (await res.json()) as {
    result?: {
      content?: { text?: string }[];
      isError?: boolean;
      structuredContent?: unknown;
    };
  };
  if (!rpc.result || rpc.result.isError) {
    return null;
  }
  if (rpc.result.structuredContent) {
    return rpc.result.structuredContent;
  }
  // oxlint-disable-next-line eslint/one-var -- text read after structuredContent check
  const text = rpc.result.content?.[0]?.text;
  return text ? (JSON.parse(text) as unknown) : null;
}

function getConceptPanelHost(): HTMLElement | null {
  let panel = document.querySelector<HTMLElement>("#concept-matches");
  if (!panel) {
    panel = document.createElement("section");
    panel.id = "concept-matches";
    panel.setAttribute("aria-label", "Matching concepts");
    panel.setAttribute("aria-live", "polite");
    panel.hidden = true;
  }
  const drawer = document.querySelector(".pagefind-ui__drawer");
  if (drawer?.parentElement && panel.nextElementSibling !== drawer) {
    drawer.before(panel);
    return panel;
  }
  if (!panel.isConnected) {
    document.querySelector("#concept-matches-anchor")?.after(panel);
  }
  return panel;
}

function appendMetaChip(metaLine: HTMLElement, text: string): void {
  const item = document.createElement("span"),
    sep = document.createElement("span");
  sep.setAttribute("aria-hidden", "true");
  sep.textContent = "·";
  item.textContent = text;
  metaLine.append(sep, item);
}

function buildConceptRow(
  hit: McpConceptHit,
  query: string,
  pinned: boolean
): HTMLElement {
  const areaSpan = document.createElement("span"),
    metaLine = document.createElement("div"),
    row = document.createElement("div"),
    subText =
      hit.alt_labels && hit.alt_labels.length > 0
        ? `also: ${hit.alt_labels.slice(0, 4).join(" · ")}`
        : (hit.definition ?? ""),
    targetUrl = hit.url ?? hit.successor_url ?? null,
    // oxlint-disable-next-line eslint/sort-vars -- titleEl reads targetUrl (TDZ)
    titleEl = targetUrl
      ? document.createElement("a")
      : document.createElement("span");

  row.className =
    "ald-concept-hit border-hairline flex flex-col gap-1 border-t py-2.5 first:border-t-0";
  row.dataset.resultItem = "true";

  if (titleEl instanceof HTMLAnchorElement && targetUrl) {
    titleEl.href = pinned
      ? targetUrl
      : withHighlightParam(targetUrl, query, window.location.origin);
    titleEl.className =
      "ald-result-primary font-display text-ink decoration-cite-ext text-[1.0625rem] leading-snug no-underline hover:underline hover:underline-offset-3";
  } else {
    titleEl.className = "font-display text-ink text-[1.0625rem] leading-snug";
  }
  titleEl.textContent = hit.label;

  metaLine.className =
    "ald-meta text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.59375rem]";
  areaSpan.textContent = areaLabelFromRoute(hit.route);
  metaLine.append(areaSpan);

  if (hit.kind) {
    appendMetaChip(metaLine, hit.kind);
  }
  if (hit.retired) {
    appendMetaChip(
      metaLine,
      hit.successor_url ? "merged → successor" : "retired"
    );
  }
  if (pinned || !targetUrl) {
    const iriCode = document.createElement("code"),
      sep = document.createElement("span");
    sep.setAttribute("aria-hidden", "true");
    sep.textContent = "·";
    iriCode.className = "font-mono text-[0.59375rem] normal-case";
    iriCode.textContent = hit.iri;
    metaLine.append(sep, iriCode);
  }

  row.append(titleEl, metaLine);

  if (subText) {
    const note = document.createElement("p");
    note.className = "font-ui text-ink-muted text-[0.8125rem] leading-snug";
    note.textContent =
      subText.length > 160 ? `${subText.slice(0, 157)}…` : subText;
    row.append(note);
  }

  return row;
}

function renderConceptMatches(
  hits: McpConceptHit[],
  total: number,
  query: string,
  pinned: boolean
): void {
  const panel = getConceptPanelHost();
  if (!panel) {
    return;
  }
  panel.replaceChildren();
  if (hits.length === 0) {
    panel.hidden = true;
    return;
  }

  panel.hidden = false;
  panel.className =
    "bg-panel border-hairline mt-3.5 mb-2 rounded-[2px] border px-4 py-3";

  // oxlint-disable-next-line eslint/one-var -- created only when hits.length > 0
  const countSpan = document.createElement("span"),
    header = document.createElement("div"),
    heading = document.createElement("span"),
    list = document.createElement("div"),
    spacer = document.createElement("span");

  header.className = "ald-meta mb-1.5 flex items-baseline gap-2";
  heading.textContent = pinned ? "Exact concept identifier" : "Concept index";
  spacer.className = "flex-1";
  countSpan.className = "text-ink-muted text-[0.59375rem]";
  countSpan.textContent = pinned
    ? "permanent IRI resolved"
    : `${hits.length} of ${total.toLocaleString("en-US")} ${total === 1 ? "concept" : "concepts"}`;

  header.append(heading, spacer, countSpan);
  for (const hit of hits) {
    list.append(buildConceptRow(hit, query, pinned));
  }
  panel.append(header, list);
}

function scheduleConceptSearch(rawQuery: string): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }

  const query = rawQuery.trim();
  kbIndex = -1;
  clearKeyboardSelection();

  if (query.length < 2) {
    renderConceptMatches([], 0, "", false);
    return;
  }

  debounceTimer = setTimeout(async () => {
    const controller = new AbortController(),
      directId = detectConceptLookup(query);
    activeAbort = controller;
    try {
      if (directId) {
        const exact = normalizeMcpConcept(
          await callMcpTool("get_concept", { id: directId }, controller.signal)
        );
        if (controller.signal.aborted) {
          return;
        }
        if (exact) {
          renderConceptMatches([exact], 1, query, true);
          return;
        }
      }

      // oxlint-disable-next-line eslint/one-var -- runs only when directId did not short-circuit
      const payload = normalizeMcpSearchPayload(
        await callMcpTool(
          "search_concepts",
          { limit: 5, query },
          controller.signal
        )
      );
      if (controller.signal.aborted) {
        return;
      }
      renderConceptMatches(
        payload.hits,
        payload.total,
        query,
        Boolean(payload.pinned && payload.hits.length === 1)
      );
    } catch {
      if (!controller.signal.aborted) {
        renderConceptMatches([], 0, "", false);
      }
    }
  }, DEBOUNCE_MS);
}

function moveSelection(delta: number): boolean {
  const items = getSelectableItems();
  if (items.length === 0) {
    return false;
  }
  clearKeyboardSelection();
  if (kbIndex < 0) {
    kbIndex = delta > 0 ? 0 : items.length - 1;
  } else {
    kbIndex =
      (((kbIndex + delta) % items.length) + items.length) % items.length;
  }
  // oxlint-disable-next-line eslint/one-var -- chosen reads updated kbIndex
  const chosen = items[kbIndex];
  if (chosen) {
    chosen.dataset.kbSelected = "true";
    chosen.scrollIntoView({ block: "nearest" });
  }
  return true;
}

function resolveTargetItem(
  items: HTMLElement[],
  fromSearchInput: boolean
): HTMLElement | undefined {
  if (kbIndex >= 0 && kbIndex < items.length) {
    return items[kbIndex];
  }
  return fromSearchInput ? items[0] : undefined;
}

function openSelectedOrFirst(fromSearchInput: boolean): boolean {
  const items = getSelectableItems(),
    // oxlint-disable-next-line eslint/sort-vars -- targetItem reads items (TDZ)
    targetItem = resolveTargetItem(items, fromSearchInput);
  if (!targetItem) {
    return false;
  }
  // oxlint-disable-next-line eslint/one-var -- link reads targetItem after guard
  const link = primaryLinkOf(targetItem);
  if (!link?.href) {
    return false;
  }
  window.location.href = withHighlightParam(
    link.getAttribute("href") ?? link.href,
    activeQuery,
    window.location.origin
  );
  return true;
}

function syncQueryFromLocation(shouldFocus: boolean): void {
  const params = new URLSearchParams(window.location.search),
    query = params.get("q") ?? "",
    searchInput = document.querySelector<HTMLInputElement>(
      ".pagefind-ui__search-input, #search-fallback-input"
    );
  setPageTitle(query);
  if (query !== activeQuery) {
    activeQuery = query;
    if (pagefindApi) {
      pagefindApi.triggerSearch(query);
    } else if (searchInput) {
      searchInput.value = query;
    }
    scheduleConceptSearch(query);
  }
  if (shouldFocus) {
    searchInput?.focus();
  }
}

function bindGlobalSearchListeners(): void {
  if (listenersBound) {
    return;
  }
  listenersBound = true;

  // Decorate clicked Pagefind result links with ?highlight=<activeQuery>
  document.addEventListener("click", (e: MouseEvent) => {
    if (!window.location.pathname.startsWith("/search")) {
      return;
    }
    const anchor = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
        "#pagefind-search a[href]"
      ),
      // oxlint-disable-next-line eslint/sort-vars -- rawHref reads anchor (TDZ)
      rawHref = anchor?.getAttribute("href");
    if (anchor && activeQuery && rawHref) {
      anchor.setAttribute(
        "href",
        withHighlightParam(rawHref, activeQuery, window.location.origin)
      );
    }
  });

  // ↑ / ↓ / Enter keyboard navigation on /search/
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (
      !window.location.pathname.startsWith("/search") ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    ) {
      return;
    }
    const target = e.target as HTMLElement | null,
      /* oxlint-disable eslint/sort-vars -- inSearchInput and inOtherField read target (TDZ) */
      inSearchInput = Boolean(
        target?.matches(".pagefind-ui__search-input, #search-fallback-input")
      ),
      inOtherField =
        Boolean(target) &&
        !inSearchInput &&
        (target?.tagName === "INPUT" ||
          target?.tagName === "TEXTAREA" ||
          target?.isContentEditable);
    /* oxlint-enable eslint/sort-vars */
    if (inOtherField) {
      return;
    }
    if (e.key === "ArrowDown") {
      if (moveSelection(1)) {
        e.preventDefault();
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (moveSelection(-1)) {
        e.preventDefault();
      }
      return;
    }
    if (
      e.key === "Enter" &&
      (inSearchInput || kbIndex >= 0) &&
      openSelectedOrFirst(inSearchInput)
    ) {
      e.preventDefault();
    }
  });

  window.addEventListener("popstate", () => {
    if (window.location.pathname.startsWith("/search")) {
      syncQueryFromLocation(false);
    }
  });
}

function mountFallbackBox(
  container: HTMLElement,
  initialQuery: string
): HTMLInputElement {
  const form = document.createElement("form"),
    input = document.createElement("input"),
    label = document.createElement("label"),
    notice = document.createElement("p");

  form.className = "mb-3";
  form.setAttribute("role", "search");
  form.addEventListener("submit", (e) => e.preventDefault());

  label.className = "sr-only";
  label.htmlFor = "search-fallback-input";
  label.textContent = "Search concepts and doctrine";

  input.id = "search-fallback-input";
  input.type = "search";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "Search concepts, synonyms, or paste a w3id.org IRI…";
  input.value = initialQuery;
  input.className =
    "font-ui border-ink bg-surface text-ink placeholder:text-ink-muted h-[54px] w-full rounded-[2px] border px-4 text-[1rem] focus-visible:outline-2 focus-visible:outline-offset-2";

  notice.className = "ald-meta text-ink-muted mt-2 text-[0.59375rem]";
  notice.textContent =
    "Full-text Pagefind fragments are built during pnpm run build; concept search via /mcp remains live.";

  input.addEventListener("input", () => {
    activeQuery = input.value;
    syncUrlParam(activeQuery);
    scheduleConceptSearch(activeQuery);
  });

  form.append(label, input, notice);
  container.replaceChildren(form);
  return input;
}

async function probePagefindAvailable(): Promise<boolean> {
  try {
    const res = await fetch("/pagefind/pagefind-entry.json");
    if (!res.ok) {
      return false;
    }
    // oxlint-disable-next-line eslint/one-var -- parsed after res.ok check
    const entry = (await res.json()) as {
      languages?: Record<string, { hash?: string; wasm?: string }>;
    };
    for (const lang of Object.values(entry.languages ?? {})) {
      if (lang.wasm) {
        fetch(`/pagefind/wasm.${lang.wasm}.pagefind`).catch(() => {
          /* prewarm best-effort */
        });
      }
      if (lang.hash) {
        fetch(`/pagefind/pagefind.${lang.hash}.pf_meta`).catch(() => {
          /* prewarm best-effort */
        });
      }
    }
    // @ts-expect-error — runtime URL resolved from the built site.
    import(/* @vite-ignore */ "/pagefind/pagefind.js").catch(() => {
      /* prewarm best-effort */
    });
    return true;
  } catch {
    return false;
  }
}

async function bootSearchPageImpl(): Promise<void> {
  const pageFindSearch =
    document.querySelector<HTMLElement>("#pagefind-search");
  if (!pageFindSearch) {
    return;
  }
  bindGlobalSearchListeners();

  // If transition:persist preserved an existing UI across navigation, resync ?q=.
  if (pageFindSearch.querySelector("form")) {
    syncQueryFromLocation(true);
    return;
  }

  // oxlint-disable-next-line eslint/one-var -- probed after transition:persist check
  const hasPagefind = await probePagefindAvailable(),
    initialQuery = new URLSearchParams(window.location.search).get("q") ?? "";

  activeQuery = initialQuery;
  setPageTitle(initialQuery);

  if (!hasPagefind) {
    const fallbackInput = mountFallbackBox(pageFindSearch, initialQuery);
    fallbackInput.focus();
    scheduleConceptSearch(initialQuery);
    return;
  }

  // @ts-expect-error — Missing types for @pagefind/default-ui package.
  // oxlint-disable-next-line eslint/one-var -- imported only when Pagefind index exists
  const { PagefindUI } = await import("@pagefind/default-ui");
  pagefindApi = new PagefindUI({
    bundlePath: "/pagefind/",
    element: "#pagefind-search",
    processTerm(term: string) {
      activeQuery = term;
      syncUrlParam(term);
      scheduleConceptSearch(term);
      return term;
    },
    showEmptyFilters: false,
    showImages: false,
    showSubResults: true,
  }) as PagefindController;

  if (initialQuery) {
    pagefindApi.triggerSearch(initialQuery);
    scheduleConceptSearch(initialQuery);
  }

  // oxlint-disable-next-line eslint/one-var -- queried after PagefindUI renders its DOM
  const clearButton = document.querySelector(".pagefind-ui__search-clear"),
    searchInput = document.querySelector<HTMLInputElement>(
      ".pagefind-ui__search-input"
    );
  if (searchInput) {
    searchInput.placeholder =
      "Search doctrine, cases, statutes, or paste a concept IRI…";
    searchInput.focus();
    searchInput.addEventListener("input", () => {
      if (searchInput.value.trim() === "") {
        activeQuery = "";
        syncUrlParam("");
        scheduleConceptSearch("");
      }
    });
  }
  clearButton?.addEventListener("click", () => {
    activeQuery = "";
    syncUrlParam("");
    scheduleConceptSearch("");
  });
}

function bootSearchPage(): Promise<void> {
  if (booting) {
    return booting;
  }
  booting = bootSearchPageImpl().finally(() => {
    booting = null;
  });
  return booting;
}

document.addEventListener("astro:page-load", () => {
  bootSearchPage().catch(() => {
    /* keep noscript/fallback intact */
  });
});
if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      bootSearchPage().catch(() => {
        /* keep noscript/fallback intact */
      });
    },
    { once: true }
  );
} else {
  bootSearchPage().catch(() => {
    /* keep noscript/fallback intact */
  });
}
