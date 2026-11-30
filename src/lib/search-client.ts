/**
 * Pure client-side helpers for `/search/`:
 * - detecting pasted concept identifiers (32-hex ID, UUID, w3id IRI, `/id/…`,
 *   or `urn:legal-taxonomy:issue:…`) so exact concept cards pin at the top;
 * - normalizing the exact JSON-RPC `worker/mcp.ts` response shapes (`items`,
 *   `pinned`, `alt_labels`, `retired`, `route`, `successor_url`);
 * - decorating internal result links with `?highlight=<query>` while
 *   preserving `#hash` sub-result anchors and respecting path segment bounds.
 */

export interface McpConceptHit {
  alt_labels?: string[];
  definition?: string;
  id: string;
  iri: string;
  kind?: "area" | "container" | "digest";
  label: string;
  retired: boolean;
  route: string;
  successor?: string;
  successor_url?: string;
  url: string | null;
}

export interface NormalizedSearchResult {
  hits: McpConceptHit[];
  pinned: McpConceptHit | null;
  total: number;
}

const CONCEPT_PATH_RE =
    /^(?:https?:\/\/)?(?:w3id\.org\/digest-law\/(?:concept\/)?|digest\.law\/id\/)\S+$/iu,
  HEX_ID_RE = /^[\da-f]{32}$/iu,
  INTERNAL_SKIP_SEGMENTS = new Set([
    "about",
    "agents",
    "api",
    "committee",
    "contact",
    "id",
    "mcp",
    "methodology",
    "pagefind",
    "protocol",
    "provenance",
    "search",
    "sitemap",
  ]),
  URN_RE = /^urn:legal-taxonomy:\S+$/iu,
  UUID_RE = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;

/**
 * Return a trimmed identifier when `rawQuery` looks like a direct concept ID,
 * UUID, `w3id.org` IRI, `/id/{id}` resolver URL, or taxonomy URN; otherwise
 * `null`.
 */
export function detectConceptLookup(rawQuery: string): string | null {
  const trimmed = rawQuery.trim();
  if (!trimmed || /\s/u.test(trimmed)) {
    return null;
  }
  if (
    HEX_ID_RE.test(trimmed) ||
    UUID_RE.test(trimmed) ||
    URN_RE.test(trimmed) ||
    CONCEPT_PATH_RE.test(trimmed) ||
    trimmed.startsWith("/id/")
  ) {
    return trimmed;
  }
  return null;
}

/** Human-readable area label from a concept `route` (first path segment). */
export function areaLabelFromRoute(route: string): string {
  const first = route.split("/")[0]?.trim() ?? "";
  if (!first) {
    return "Concept";
  }
  return first
    .split("-")
    .filter(Boolean)
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

/** Validate and normalize one concept object returned by `worker/mcp.ts`. */
export function normalizeMcpConcept(raw: unknown): McpConceptHit | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== "string" ||
    typeof obj.iri !== "string" ||
    typeof obj.label !== "string"
  ) {
    return null;
  }
  return {
    ...(Array.isArray(obj.alt_labels)
      ? {
          alt_labels: obj.alt_labels.filter(
            (v): v is string => typeof v === "string"
          ),
        }
      : {}),
    ...(typeof obj.definition === "string"
      ? { definition: obj.definition }
      : {}),
    id: obj.id,
    iri: obj.iri,
    ...(obj.kind === "area" || obj.kind === "container" || obj.kind === "digest"
      ? { kind: obj.kind }
      : {}),
    label: obj.label,
    retired: Boolean(obj.retired),
    route: typeof obj.route === "string" ? obj.route : "",
    ...(typeof obj.successor === "string" ? { successor: obj.successor } : {}),
    ...(typeof obj.successor_url === "string"
      ? { successor_url: obj.successor_url }
      : {}),
    url: typeof obj.url === "string" ? obj.url : null,
  };
}

/** Normalize a `search_concepts` payload from `worker/mcp.ts` (`{ items, pinned, total }`). */
export function normalizeMcpSearchPayload(
  raw: unknown
): NormalizedSearchResult {
  if (!raw || typeof raw !== "object") {
    return { hits: [], pinned: null, total: 0 };
  }
  /* oxlint-disable eslint/sort-vars -- hits reads itemsRaw, total reads hits (TDZ) */
  const obj = raw as Record<string, unknown>,
    itemsRaw = Array.isArray(obj.items) ? obj.items : [],
    hits = itemsRaw
      .map(normalizeMcpConcept)
      .filter((item): item is McpConceptHit => item !== null),
    pinned = normalizeMcpConcept(obj.pinned),
    total = typeof obj.total === "number" ? obj.total : hits.length;
  /* oxlint-enable eslint/sort-vars */
  return { hits, pinned, total };
}

/**
 * Attach `?highlight=<query>` to internal corpus links (digests, audits,
 * authority indexes, retained sources) while leaving external URLs, chrome
 * pages, and `#hash` fragments intact.
 */
export function withHighlightParam(
  href: string,
  rawQuery: string,
  origin = "https://digest.law"
): string {
  const query = rawQuery.trim();
  if (query.length < 2 || !href) {
    return href;
  }
  try {
    const base = new URL(origin),
      target = new URL(href, base),
      // oxlint-disable-next-line eslint/sort-vars -- firstSeg reads target (TDZ)
      firstSeg = target.pathname.split("/")[1] ?? "";
    if (target.origin !== base.origin) {
      return href;
    }
    if (target.pathname === "/" || INTERNAL_SKIP_SEGMENTS.has(firstSeg)) {
      return href;
    }
    target.searchParams.set("highlight", query);
    return href.startsWith("http://") || href.startsWith("https://")
      ? target.href
      : `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return href;
  }
}
