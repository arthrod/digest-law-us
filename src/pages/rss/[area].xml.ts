/**
 * Per-area RSS 2.0 feeds at `/rss/{area}.xml`.
 *
 * Runs `feedDigests(corpus)` once across the entire corpus so global
 * boilerplate deduplication stays accurate even in single-digest areas.
 */
import rss from "@astrojs/rss";
import type { APIRoute } from "astro";

import { cacheKeyFrom, subtreeStamps } from "@/lib/cache-keys";
import { getCorpus } from "@/lib/corpus";
import {
  areaFeedOptions,
  feedDigests,
  recentlyRevised,
  withLedes,
} from "@/lib/feed";
import type { FeedDigest } from "@/lib/feed";

interface AreaFeedProps {
  areaLabel: string;
  digests: FeedDigest[];
  slugPath: string;
}

export async function getStaticPaths() {
  /* oxlint-disable eslint/sort-vars -- all reads corpus (TDZ) */
  const corpus = await getCorpus(),
    all = feedDigests(corpus),
    byArea = new Map<string, FeedDigest[]>();
  /* oxlint-enable eslint/sort-vars */
  for (const digest of all) {
    const list = byArea.get(digest.areaSlug);
    if (list) {
      list.push(digest);
    } else {
      byArea.set(digest.areaSlug, [digest]);
    }
  }
  return corpus.areas.map((area) => ({
    cacheKey: cacheKeyFrom("rss-area", [
      ...subtreeStamps(area, corpus.sourcesByBundle),
    ]),
    params: { area: area.slugPath },
    props: {
      areaLabel: area.label,
      digests: byArea.get(area.slugPath) ?? [],
      slugPath: area.slugPath,
    } satisfies AreaFeedProps,
  }));
}

export const GET: APIRoute = async ({ props }) => {
  const { areaLabel, digests, slugPath } = props as AreaFeedProps,
    corpus = await getCorpus(),
    entries = withLedes(recentlyRevised(digests), corpus);
  return rss(areaFeedOptions({ label: areaLabel, slugPath }, entries));
};
