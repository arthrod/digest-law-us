/**
 * Retained-source pages reproduce third-party text (cases, statutes,
 * articles). Search engines should rank the digest that cites a source, not
 * a copy of its text, so none of these pages is indexed or archived.
 *
 * Shared by the Worker (X-Robots-Tag), SourceView (robots meta) and the
 * sitemap filter in astro.config.ts. Keep it free of Astro and Node imports:
 * the Worker bundle pulls it in directly.
 */

/**
 * `…/sources/{slug}/`, plus the `/2/`…`/n/` continuations SourceView emits
 * for texts over ~200 KB.
 */
export const SOURCE_PAGE = /\/sources\/[^/]+(?:\/\d+)?\/?$/u,
  SOURCE_ROBOTS = "noindex, noarchive";

export function isSourcePage(pathname: string): boolean {
  return SOURCE_PAGE.test(pathname);
}
