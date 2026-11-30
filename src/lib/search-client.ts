/**
 * Pure client-side helpers for `/search/`:
 * - detecting pasted concept identifiers (32-hex ID, UUID, w3id IRI, `/id/…`,
 *   or `urn:legal-taxonomy:issue:…`) so exact concept cards pin at the top;
 * - decorating internal result links with `?highlight=<query>` while
 *   preserving `#hash` sub-result anchors.
 */

const CONCEPT_PATH_RE =
    /^(?:https?:\/\/)?(?:w3id\.org\/digest-law\/(?:concept\/)?|digest\.law\/id\/)\S+$/iu,
  HEX_ID_RE = /^[\da-f]{32}$/iu,
  INTERNAL_SKIP_PREFIXES = [
    "/about",
    "/agents",
    "/api/",
    "/committee",
    "/contact",
    "/id/",
    "/mcp",
    "/methodology",
    "/pagefind/",
    "/protocol",
    "/provenance/",
    "/search",
    "/sitemap",
  ],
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
      target = new URL(href, base);
    if (target.origin !== base.origin) {
      return href;
    }
    if (
      target.pathname === "/" ||
      INTERNAL_SKIP_PREFIXES.some((prefix) =>
        target.pathname.startsWith(prefix)
      )
    ) {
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
