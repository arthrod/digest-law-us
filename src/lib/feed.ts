/**
 * `/rss.xml`, `/rss/{area}.xml`, and `/recent/`: the most recently revised
 * digests, newest first.
 *
 * Pure functions over plain data, so the feed can be tested without a
 * build. Imported only by the feed and recent routes, not by `[...path].astro`
 * (rebuild tier 1).
 */
import type { RSSFeedItem, RSSOptions } from "@astrojs/rss";

import type { Corpus } from "./corpus";
import { DAY, dateOf } from "./dates";
import { describeDigest, ledeOf } from "./describe";
import { SITE_BASE } from "./iri";
import { humanize } from "./labels";
import { FEED_TITLE } from "./seo";
import { pageUrl } from "./skos";

/** Items in the feed. */
export const FEED_SIZE = 50;

/** One digest, as much of it as the feed needs. */
export interface FeedDigest {
  /** Label of the digest's area (the first breadcrumb). */
  area: string;
  /** Top-level area route segment (e.g. "evidence-law"). */
  areaSlug: string;
  definition: string;
  description: string;
  label: string;
  /** The digest's opening paragraph, as plain text (see withLedes). */
  lede?: string;
  /** Frontmatter `modified`: a `YYYY-MM-DD` day on 15,494 of 15,526 digests. */
  modified?: string;
  slugPath: string;
  /** Frontmatter `timestamp`: an ISO date-time, when the digest was generated. */
  timestamp?: string;
}

export interface FeedEntry extends FeedDigest {
  revised: Date;
}

// oxlint-disable-next-line eslint/one-var -- an exported const cannot join this private list
const FEED_URL = `${SITE_BASE}rss.xml`,
  XML_ESCAPES: Record<string, string> = {
    '"': "&quot;",
    "&": "&amp;",
    "'": "&apos;",
    "<": "&lt;",
    ">": "&gt;",
  };

function escapeXml(text: string): string {
  return text.replaceAll(/["&'<>]/gu, (char) => XML_ESCAPES[char] ?? char);
}

/**
 * When a digest was last revised. `modified` is the revision day; the
 * generation `timestamp` gives the time of day only when it falls on that
 * same day (a digest revised after it was generated keeps its revision day,
 * at midnight UTC). With no readable `modified`, the timestamp stands alone.
 */
export function revisedAt(modified?: string, timestamp?: string): Date | null {
  const revised = dateOf(modified),
    stamp = dateOf(timestamp);
  if (!revised) {
    return stamp;
  }
  if (
    modified &&
    DAY.test(modified) &&
    stamp?.toISOString().slice(0, 10) === modified
  ) {
    return stamp;
  }
  return revised;
}

/** The `size` most recently revised digests, newest first; ties by path. */
export function recentlyRevised(
  digests: Iterable<FeedDigest>,
  size: number = FEED_SIZE
): FeedEntry[] {
  const entries: FeedEntry[] = [];
  for (const digest of digests) {
    const revised = revisedAt(digest.modified, digest.timestamp);
    if (revised) {
      entries.push({ ...digest, revised });
    }
  }
  return entries
    .toSorted(
      (a, b) =>
        b.revised.getTime() - a.revised.getTime() ||
        a.slugPath.localeCompare(b.slugPath)
    )
    .slice(0, size);
}

type DigestData = Partial<Record<keyof FeedDigest, string | undefined>>;

/**
 * Every digest in the corpus tree, with its area's label. A description
 * shared with any other digest is boilerplate written by the research run
 * ("Derived from retained sources of the research run." on 13,114 digests),
 * not a description, so it is dropped.
 */
export function feedDigests(
  corpus: Pick<Corpus, "nodeBySlugPath">
): FeedDigest[] {
  const digests = [...corpus.nodeBySlugPath.values()].flatMap((node) =>
      node.digest ? [{ data: node.digest.data as DigestData, node }] : []
    ),
    uses = new Map<string, number>();
  for (const { data } of digests) {
    const description = data.description ?? "";
    uses.set(description, (uses.get(description) ?? 0) + 1);
  }
  return digests.map(({ data, node }) => {
    const [areaSlug = ""] = node.slugPath.split("/"),
      description = data.description ?? "";
    return {
      area: corpus.nodeBySlugPath.get(areaSlug)?.label ?? humanize(areaSlug),
      areaSlug,
      definition: data.definition ?? "",
      description: (uses.get(description) ?? 0) > 1 ? "" : description,
      label: node.label,
      modified: data.modified,
      slugPath: node.slugPath,
      timestamp: data.timestamp,
    };
  });
}

/**
 * The entries with their digests' opening paragraphs. Run on the chosen
 * entries only: it reads each one's rendered HTML.
 */
export function withLedes(
  entries: FeedEntry[],
  corpus: Pick<Corpus, "nodeBySlugPath">
): FeedEntry[] {
  return entries.map((entry) => ({
    ...entry,
    lede: ledeOf(
      corpus.nodeBySlugPath.get(entry.slugPath)?.digest?.rendered?.html
    ),
  }));
}

function feedItem(entry: FeedEntry): RSSFeedItem {
  const day = entry.revised.toISOString().slice(0, 10),
    link = pageUrl(entry.slugPath);
  return {
    categories: [entry.area],
    // One guid per revision: readers that saw an earlier revision show the
    // digest again when it is revised.
    customData: `<guid isPermaLink="false">${escapeXml(`${link}#revised-${day}`)}</guid>`,
    description: describeDigest(entry),
    link,
    pubDate: entry.revised,
    title: entry.label,
  };
}

/** Options for `@astrojs/rss`. Deterministic: the same corpus gives the same bytes. */
export function feedOptions(entries: FeedEntry[]): RSSOptions {
  const [newest] = entries,
    channel = [
      "<language>en-us</language>",
      "<copyright>CC BY 4.0 — American Legal Digest</copyright>",
      `<atom:link href="${FEED_URL}" rel="self" type="application/rss+xml"/>`,
    ];
  if (newest) {
    channel.push(
      `<lastBuildDate>${newest.revised.toUTCString()}</lastBuildDate>`
    );
  }
  return {
    customData: channel.join(""),
    description: `The ${entries.length} most recently revised digest${entries.length === 1 ? "" : "s"} in the American Legal Digest, a public reference of American law with retained primary sources.`,
    items: entries.map(feedItem),
    site: SITE_BASE,
    title: FEED_TITLE,
    xmlns: { atom: "http://www.w3.org/2005/Atom" },
  };
}

/** Per-area RSS options for `/rss/{areaSlug}.xml`. */
export function areaFeedOptions(
  area: { label: string; slugPath: string },
  entries: FeedEntry[]
): RSSOptions {
  /* oxlint-disable eslint/sort-vars -- channel reads selfUrl (TDZ) */
  const [newest] = entries,
    selfUrl = `${SITE_BASE}rss/${escapeXml(area.slugPath)}.xml`,
    channel = [
      "<language>en-us</language>",
      "<copyright>CC BY 4.0 — American Legal Digest</copyright>",
      `<atom:link href="${selfUrl}" rel="self" type="application/rss+xml"/>`,
    ];
  /* oxlint-enable eslint/sort-vars */
  if (newest) {
    channel.push(
      `<lastBuildDate>${newest.revised.toUTCString()}</lastBuildDate>`
    );
  }
  return {
    customData: channel.join(""),
    description:
      entries.length === 0
        ? `Recent revisions in ${area.label} — American Legal Digest.`
        : `The ${entries.length} most recently revised digest${entries.length === 1 ? "" : "s"} in ${area.label}, American Legal Digest.`,
    items: entries.map(feedItem),
    site: `${SITE_BASE}${area.slugPath}/`,
    title: `${area.label} — American Legal Digest`,
    xmlns: { atom: "http://www.w3.org/2005/Atom" },
  };
}
