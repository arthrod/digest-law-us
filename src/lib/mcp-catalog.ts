/**
 * Compact concept catalog and ranked search engine for the public MCP server.
 *
 * The registry on disk is >20 MB. The Worker must not bundle it.
 * `scripts/write-mcp-catalog.ts` writes this catalog to `dist/mcp-catalog.json`
 * after `astro build`, and the Worker fetches that asset once per isolate —
 * the same pattern as `/id-map.json`.
 *
 * Keep this module free of Node and Astro imports so the Worker bundle stays
 * tiny; only pure text-folding and query-parsing helpers are imported.
 */

import { isBoilerplate } from "./describe";
import { fold, slug } from "./fold";
import {
  branchMatchesTokens,
  branchPositiveWords,
  matchesParsedQuery,
  parseQuery,
  tokenize,
} from "./textsearch";
import type { ParsedQuery } from "./textsearch";

export type ConceptKind = "area" | "container" | "digest";

export interface CatalogSource {
  id: string;
  keys: readonly string[];
  label: string;
  replacedBy?: string;
  retired?: string;
}

export interface CatalogConcept {
  altLabels?: string[];
  definition?: string;
  id: string;
  kind?: ConceptKind;
  label: string;
  retired: boolean;
  /** Current route (the last key). Empty routes are omitted. */
  route: string;
  /** Current route of the concept that absorbed this one, when merged. */
  successor?: string;
}

export interface Catalog {
  concepts: CatalogConcept[];
  version: 1;
}

export interface ListQuery {
  /** First path segment, or a longer route prefix. */
  area: string;
  includeRetired: boolean;
  kind?: ConceptKind;
  limit: number;
  page: number;
}

export interface AreaFacet {
  area: string;
  count: number;
}

export interface SearchQuery {
  area?: string;
  includeRetired?: boolean;
  kind?: ConceptKind;
  limit: number;
  page?: number;
  query: string;
  substring?: boolean;
}

export interface SearchResultPage {
  facets: { areas: AreaFacet[] };
  items: CatalogConcept[];
  pinned?: CatalogConcept;
  total: number;
}

export interface SkosConceptMetadata {
  altLabels: string[];
  definition?: string;
  hasDigestSignals: boolean;
  label?: string;
}

interface IndexedConcept {
  altFolded: string[];
  altTokens: string[];
  area: string;
  concept: CatalogConcept;
  depth: number;
  fieldTokens: string[];
  foldedHaystack: string;
  labelFolded: string;
  labelTokens: string[];
  order: number;
  routeFolded: string;
}

const AREA_SPLIT = "/",
  /** Boundary token inserted between fields so phrases never bridge fields. */
  BOUNDARY = "\u0000",
  /** A concept node's `@id` in the SKOS dump; the id is the last segment. */
  CONCEPT_IRI = /\/concept\/(?<id>[0-9a-f]{32})$/u,
  DASHED_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu,
  DEFINITION_MAX = 220,
  FACET_LIMIT = 15,
  HEX_ID = /^[0-9a-f]{32}$/iu,
  ID_IN_URL =
    /(?:\/concept\/|\/id\/)(?<id>[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/iu,
  LEGACY_URL = /^https?:\/\/w3id\.org\/digest-law\/us\/(?<route>.+?)\/?$/iu,
  SITE_URL = /^https?:\/\/(?:www\.)?digest\.law\/(?<route>.+?)\/?$/iu,
  indexCache = new WeakMap<Catalog, IndexedConcept[]>();

function currentRoute(keys: readonly string[]): string {
  return keys.at(-1) ?? "";
}

/**
 * Follow `replacedBy` to a live concept. A cycle, a missing id, or a chain
 * that ends on a tombstone yields no successor — the record stays a tombstone.
 */
function successorRoute(
  byId: ReadonlyMap<string, CatalogSource>,
  id: string
): string | undefined {
  const seen = new Set<string>();
  let record = byId.get(id);
  while (record?.replacedBy) {
    if (seen.has(record.id)) {
      return undefined;
    }
    seen.add(record.id);
    record = byId.get(record.replacedBy);
  }
  if (!record || record.retired || record.id === id) {
    return undefined;
  }
  // oxlint-disable-next-line eslint/one-var -- route is only known after the chain walk
  const route = currentRoute(record.keys);
  return route || undefined;
}

/** One row per concept that still has a route. Order follows the registry. */
export function toCatalog(records: readonly CatalogSource[]): Catalog {
  const byId = new Map(records.map((record) => [record.id, record])),
    concepts: CatalogConcept[] = [];
  for (const record of records) {
    const route = currentRoute(record.keys);
    if (!route) {
      continue;
    }
    // oxlint-disable-next-line eslint/one-var -- retired is per record, after the empty-route skip
    const retired = Boolean(record.retired),
      successor = retired ? successorRoute(byId, record.id) : undefined;
    concepts.push({
      id: record.id,
      label: record.label,
      retired,
      route,
      ...(successor ? { successor } : {}),
    });
  }
  return { concepts, version: 1 };
}

function areaOf(route: string): string {
  const slash = route.indexOf(AREA_SPLIT);
  return slash === -1 ? route : route.slice(0, slash);
}

function urnToRoute(urn: string): string {
  return urn
    .replace(/^urn:legal-taxonomy:issue:/iu, "")
    .split(".")
    .map((seg) => slug(seg, "-"))
    .filter(Boolean)
    .join("/");
}

export function normalizeRouteInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  if (/^urn:legal-taxonomy:issue:/iu.test(trimmed)) {
    return urnToRoute(trimmed);
  }
  // oxlint-disable-next-line eslint/one-var -- URL checks run after URN check
  const legacy = LEGACY_URL.exec(trimmed)?.groups?.route,
    site = SITE_URL.exec(trimmed)?.groups?.route,
    // oxlint-disable-next-line eslint/sort-vars -- extracted depends on legacy and site
    extracted = legacy ?? site ?? trimmed;
  return extracted
    .replace(/[?#].*$/u, "")
    .replaceAll(/^\/+|\/+$/gu, "")
    .toLowerCase();
}

function inArea(route: string, area: string): boolean {
  if (!area) {
    return true;
  }
  // oxlint-disable-next-line eslint/one-var -- clean computed after empty guard
  const clean = normalizeRouteInput(area);
  if (!clean) {
    return true;
  }
  return route === clean || route.startsWith(`${clean}${AREA_SPLIT}`);
}

function buildIndex(catalog: Catalog): IndexedConcept[] {
  const cached = indexCache.get(catalog);
  if (cached) {
    return cached;
  }
  // oxlint-disable-next-line eslint/one-var -- built only on cache miss
  const built = catalog.concepts.map((concept, order): IndexedConcept => {
    const altFolded = (concept.altLabels ?? []).map(fold).filter(Boolean),
      altTokens = (concept.altLabels ?? []).flatMap((alt) => [
        BOUNDARY,
        ...tokenize(alt),
      ]),
      defFolded = concept.definition ? fold(concept.definition) : "",
      defTokens = concept.definition ? tokenize(concept.definition) : [],
      depth = concept.route.split(AREA_SPLIT).length,
      labelFolded = fold(concept.label),
      labelTokens = tokenize(concept.label),
      routeFolded = fold(concept.route),
      routeTokens = tokenize(concept.route);
    return {
      altFolded,
      altTokens: altTokens.filter((tok) => tok !== BOUNDARY),
      area: areaOf(concept.route),
      concept,
      depth,
      fieldTokens: [
        ...labelTokens,
        ...altTokens,
        BOUNDARY,
        ...routeTokens,
        ...(defTokens.length > 0 ? [BOUNDARY, ...defTokens] : []),
      ],
      foldedHaystack: [
        labelFolded,
        ...altFolded,
        routeFolded,
        ...(defFolded ? [defFolded] : []),
      ].join("\n"),
      labelFolded,
      labelTokens,
      order,
      routeFolded,
    };
  });
  indexCache.set(catalog, built);
  return built;
}

function hasContiguousWords(
  haystack: readonly string[],
  words: readonly string[]
): boolean {
  if (words.length === 0 || words.length > haystack.length) {
    return false;
  }
  for (let idx = 0; idx + words.length <= haystack.length; idx += 1) {
    if (words.every((w, offset) => haystack[idx + offset] === w)) {
      return true;
    }
  }
  return false;
}

function scoreBranchWords(
  entry: IndexedConcept,
  words: readonly string[],
  foldedCandidate: string
): number {
  if (foldedCandidate && entry.labelFolded === foldedCandidate) {
    return 1000;
  }
  if (foldedCandidate && entry.altFolded.includes(foldedCandidate)) {
    return 720;
  }
  if (foldedCandidate && entry.labelFolded.startsWith(`${foldedCandidate} `)) {
    return 520;
  }
  if (hasContiguousWords(entry.labelTokens, words)) {
    return 380;
  }
  if (words.length > 0 && words.every((w) => entry.labelTokens.includes(w))) {
    return 240;
  }
  if (
    words.length > 0 &&
    words.every(
      (w) => entry.labelTokens.includes(w) || entry.altTokens.includes(w)
    )
  ) {
    return 160;
  }
  return 60;
}

function scoreEntry(
  entry: IndexedConcept,
  foldedQuery: string,
  parsed: ParsedQuery
): number {
  let kindBonus = 0,
    score = scoreBranchWords(entry, parsed.positiveWords, foldedQuery);
  for (const branch of parsed.branches) {
    if (!branchMatchesTokens(branch, entry.fieldTokens)) {
      continue;
    }
    const words = branchPositiveWords(branch),
      // oxlint-disable-next-line eslint/sort-vars -- branchFolded depends on words
      branchFolded = words.join(" "),
      // oxlint-disable-next-line eslint/sort-vars -- branchScore depends on branchFolded
      branchScore = scoreBranchWords(entry, words, branchFolded);
    if (branchScore > score) {
      score = branchScore;
    }
  }
  if (entry.concept.kind === "digest") {
    kindBonus = 25;
  } else if (entry.concept.kind === "area") {
    kindBonus = 15;
  }
  const brevityBonus = Math.round(80 / (1 + entry.labelTokens.length * 0.25));
  return score + brevityBonus + kindBonus;
}

function normalizeIdInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  if (HEX_ID.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (DASHED_UUID.test(trimmed)) {
    return trimmed.replaceAll("-", "").toLowerCase();
  }
  // oxlint-disable-next-line eslint/one-var -- URL regex runs only after direct hex/UUID checks
  const urlMatch = ID_IN_URL.exec(trimmed);
  return urlMatch?.groups?.id?.replaceAll("-", "").toLowerCase() ?? "";
}

/** Match a concept id, UUID, w3id IRI, site URL, URN, or exact current route. */
export function findConcept(
  catalog: Catalog,
  spec: { id: string; route: string }
): CatalogConcept | undefined {
  const idFromId = normalizeIdInput(spec.id),
    idFromRoute = idFromId ? "" : normalizeIdInput(spec.route),
    resolvedId = idFromId || idFromRoute;
  if (resolvedId) {
    return catalog.concepts.find((concept) => concept.id === resolvedId);
  }
  // oxlint-disable-next-line eslint/one-var -- route normalized only when input is not an id
  const route = normalizeRouteInput(spec.route || spec.id);
  if (route) {
    return catalog.concepts.find((concept) => concept.route === route);
  }
  return undefined;
}

function computeAreaFacets(entries: readonly IndexedConcept[]): AreaFacet[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    counts.set(entry.area, (counts.get(entry.area) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([area, count]) => ({ area, count }))
    .toSorted((a, b) => b.count - a.count || a.area.localeCompare(b.area))
    .slice(0, FACET_LIMIT);
}

/**
 * Ranked, paginated concept search with word-boundary matching, phrases,
 * prefixes, proximity, exclusions, area facets, and reference resolution.
 */
export function searchConceptsPage(
  catalog: Catalog,
  options: SearchQuery
): SearchResultPage {
  const foldedQuery = fold(options.query),
    includeRetired = Boolean(options.includeRetired),
    limit = Math.max(1, options.limit),
    page = Math.max(1, options.page ?? 1);
  if (!foldedQuery) {
    return { facets: { areas: [] }, items: [], total: 0 };
  }
  // oxlint-disable-next-line eslint/one-var -- reference check runs after empty guard
  const direct = findConcept(catalog, {
      id: options.query,
      route: options.query,
    }),
    index = buildIndex(catalog),
    parsed = parseQuery(options.query),
    // oxlint-disable-next-line eslint/sort-vars -- pinned depends on direct
    pinned =
      direct &&
      (includeRetired || !direct.retired) &&
      (!options.kind || direct.kind === options.kind) &&
      (!options.area || inArea(direct.route, options.area))
        ? direct
        : undefined,
    scored: { entry: IndexedConcept; score: number }[] = [];

  for (const entry of index) {
    if (!includeRetired && entry.concept.retired) {
      continue;
    }
    if (options.kind && entry.concept.kind !== options.kind) {
      continue;
    }
    const isHit = options.substring
      ? entry.foldedHaystack.includes(foldedQuery)
      : matchesParsedQuery(parsed, entry.fieldTokens);
    if (!isHit) {
      continue;
    }
    scored.push({
      entry,
      score: scoreEntry(entry, foldedQuery, parsed),
    });
  }

  if (pinned && !scored.some((item) => item.entry.concept.id === pinned.id)) {
    const pinnedEntry = index.find((e) => e.concept.id === pinned.id);
    if (pinnedEntry) {
      scored.push({ entry: pinnedEntry, score: 2000 });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.depth - b.entry.depth ||
      a.entry.order - b.entry.order
  );

  // oxlint-disable-next-line eslint/one-var -- facets reflect area distribution before area slice
  const areaFiltered = options.area
      ? scored.filter((s) => inArea(s.entry.concept.route, options.area ?? ""))
      : scored,
    facets = { areas: computeAreaFacets(scored.map((s) => s.entry)) },
    start = (page - 1) * limit;

  return {
    facets,
    items: areaFiltered
      .slice(start, start + limit)
      .map((item) => item.entry.concept),
    ...(pinned ? { pinned } : {}),
    total: areaFiltered.length,
  };
}

/** Ranked match on concept labels, synonyms, and routes (convenience wrapper). */
export function searchConcepts(
  catalog: Catalog,
  query: string,
  limit: number,
  includeRetired: boolean
): CatalogConcept[] {
  return searchConceptsPage(catalog, {
    includeRetired,
    limit,
    page: 1,
    query,
  }).items;
}

export function listConcepts(
  catalog: Catalog,
  query: ListQuery
): { items: CatalogConcept[]; total: number } {
  const matched = catalog.concepts.filter(
      (concept) =>
        (query.includeRetired || !concept.retired) &&
        (!query.kind || concept.kind === query.kind) &&
        inArea(concept.route, query.area)
    ),
    start = (query.page - 1) * query.limit;
  return {
    items: matched.slice(start, start + query.limit),
    total: matched.length,
  };
}

/**
 * Keep only what a reader can open: a live concept whose page was not built
 * this time is dropped, and a successor link is kept only if that page exists.
 * Tombstones stay — `/id/{id}` answers for them whether or not a page does.
 */
export function withBuiltPages(
  catalog: Catalog,
  hasPage: (route: string) => boolean
): { catalog: Catalog; dropped: string[] } {
  const concepts: CatalogConcept[] = [],
    dropped: string[] = [];
  for (const concept of catalog.concepts) {
    if (!concept.retired && !hasPage(concept.route)) {
      dropped.push(concept.route);
      continue;
    }
    if (concept.successor && !hasPage(concept.successor)) {
      const { successor: _gone, ...rest } = concept;
      concepts.push(rest);
      continue;
    }
    concepts.push(concept);
  }
  return { catalog: { concepts, version: catalog.version }, dropped };
}

/** A JSON-LD literal in any of its shapes: "x", {"@value": "x"}, or a list of those. */
function labelValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return labelValue(value[0]);
  }
  // oxlint-disable-next-line eslint/one-var -- only objects reach this point
  const literal = (value as { "@value"?: unknown } | null)?.["@value"];
  return typeof literal === "string" ? literal : undefined;
}

function labelValues(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(labelValues);
  }
  const literal = (value as { "@value"?: unknown } | null)?.["@value"];
  return typeof literal === "string" ? [literal] : [];
}

function truncateDefinition(text: string): string {
  const clean = text.replaceAll(/\s+/gu, " ").trim();
  if (clean.length <= DEFINITION_MAX) {
    return clean;
  }
  // oxlint-disable-next-line eslint/one-var -- cut computed only past DEFINITION_MAX
  const cut = clean.lastIndexOf(" ", DEFINITION_MAX - 1);
  return `${clean.slice(0, cut > 80 ? cut : DEFINITION_MAX - 1)}…`;
}

/** Extract prefLabel, alt/historical labels, non-boilerplate definition, and digest signals from SKOS JSON-LD. */
export function currentSkosMetadata(
  skos: unknown
): Map<string, SkosConceptMetadata> {
  const graph = (skos as { "@graph"?: unknown } | null)?.["@graph"],
    meta = new Map<string, SkosConceptMetadata>();
  if (!Array.isArray(graph)) {
    return meta;
  }
  for (const node of graph as Record<string, unknown>[]) {
    const id = CONCEPT_IRI.exec(String(node?.["@id"] ?? ""))?.groups?.id;
    if (!id) {
      continue;
    }
    // oxlint-disable-next-line eslint/one-var -- fields read only after id matches
    const altLabels = [
        ...new Set([
          ...labelValues(node?.["skos:altLabel"]),
          ...labelValues(node?.["digest:historicalLabel"]),
        ]),
      ].filter(Boolean),
      hasDigestSignals = Boolean(
        node?.["dct:modified"] ||
        node?.["dct:created"] ||
        node?.["skos:definition"] ||
        node?.["skos:broader"] ||
        node?.["digest:corpusIssueId"]
      ),
      label = labelValue(node?.["skos:prefLabel"]),
      rawDef = labelValue(node?.["skos:definition"]),
      // oxlint-disable-next-line eslint/sort-vars -- definition depends on rawDef
      definition =
        rawDef && !isBoilerplate(rawDef)
          ? truncateDefinition(rawDef)
          : undefined;
    meta.set(id, {
      altLabels,
      ...(definition ? { definition } : {}),
      hasDigestSignals,
      ...(label ? { label } : {}),
    });
  }
  return meta;
}

/**
 * Concept id → current preferred label, read from the build's SKOS dump
 * (`dist/skos.jsonld`).
 */
export function currentLabels(skos: unknown): Map<string, string> {
  const labels = new Map<string, string>();
  for (const [id, entry] of currentSkosMetadata(skos)) {
    if (entry.label) {
      labels.set(id, entry.label);
    }
  }
  return labels;
}

/** Enrich catalog concepts with current labels, synonyms, definitions, and node `kind`. */
export function withSkosMetadata(
  catalog: Catalog,
  metadata: ReadonlyMap<string, SkosConceptMetadata>,
  isDigestRoute?: (route: string) => boolean
): { catalog: Catalog; refreshed: number } {
  let refreshed = 0;
  const concepts = catalog.concepts.map((concept) => {
    const entry = metadata.get(concept.id),
      isArea = !concept.route.includes(AREA_SPLIT),
      isDigest =
        !isArea &&
        (isDigestRoute?.(concept.route) ?? Boolean(entry?.hasDigestSignals)),
      nextLabel = entry?.label ?? concept.label;
    let kind: ConceptKind | undefined;
    if (concept.retired) {
      kind = undefined;
    } else if (isArea) {
      kind = "area";
    } else if (isDigest) {
      kind = "digest";
    } else if (metadata.size > 0 || isDigestRoute) {
      kind = "container";
    }
    if (entry?.label && entry.label !== concept.label) {
      refreshed += 1;
    }
    return {
      ...concept,
      label: nextLabel,
      ...(entry?.altLabels.length ? { altLabels: entry.altLabels } : {}),
      ...(entry?.definition ? { definition: entry.definition } : {}),
      ...(kind ? { kind } : {}),
    };
  });
  return { catalog: { concepts, version: catalog.version }, refreshed };
}

/** The catalog with each concept's label replaced by its current one, where known. */
export function withCurrentLabels(
  catalog: Catalog,
  labels: ReadonlyMap<string, string>
): { catalog: Catalog; refreshed: number } {
  let refreshed = 0;
  const concepts = catalog.concepts.map((concept) => {
    const label = labels.get(concept.id);
    if (!label || label === concept.label) {
      return concept;
    }
    refreshed += 1;
    return { ...concept, label };
  });
  return { catalog: { concepts, version: catalog.version }, refreshed };
}
