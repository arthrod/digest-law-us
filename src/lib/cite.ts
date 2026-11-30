/**
 * Permanent concept IRI, Bluebook-style doctrinal citation, Markdown link,
 * BibTeX record, and Highwire/Zotero `<meta name="citation_*">` metadata for
 * digest pages.
 */

import { conceptIriFor } from "./concept-ids";
import { SITE_BASE } from "./iri";
import { formatDate } from "./labels";

export interface CitationInput {
  areaLabel: string;
  created?: string;
  label: string;
  modified?: string;
  slugPath: string;
}

export interface CitationMetaTag {
  content: string;
  name: string;
}

export interface DigestCitation {
  bibtex: string;
  id?: string;
  iri: string;
  legalCitation: string;
  markdown: string;
  metaTags: CitationMetaTag[];
  pageUrl: string;
  registered: boolean;
  shortUrl: string;
}

const ISO_DATE_PREFIX_RE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})/u;

function escapeBibtex(value: string): string {
  return value
    .replaceAll("\\", "\\textbackslash{}")
    .replaceAll("{", "\\{")
    .replaceAll("}", "\\}")
    .replaceAll("&", "\\&")
    .replaceAll("%", "\\%")
    .replaceAll("$", "\\$")
    .replaceAll("#", "\\#")
    .replaceAll("_", "\\_");
}

function bibtexKey(slugPath: string, id?: string): string {
  if (id) {
    return `digestlaw_${id.slice(0, 12)}`;
  }
  const slug = slugPath
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "");
  return `digestlaw_${slug.slice(0, 32) || "concept"}`;
}

function normalizeHighwireDate(raw?: string): {
  date?: string;
  year?: string;
} {
  if (!raw) {
    return {};
  }
  const match = ISO_DATE_PREFIX_RE.exec(raw.trim());
  if (!match?.groups) {
    return {};
  }
  // oxlint-disable-next-line eslint/one-var -- destructured after match guard
  const { day, month, year } = match.groups;
  return {
    date: `${year}/${month}/${day}`,
    year,
  };
}

export function buildDigestCitation(input: CitationInput): DigestCitation {
  const { areaLabel, created, label, modified, slugPath } = input,
    /* oxlint-disable eslint/sort-vars -- each declarator reads earlier ones (TDZ) */
    resolved = conceptIriFor(slugPath),
    id = resolved.record?.id,
    { iri, registered } = resolved,
    pageUrl = `${SITE_BASE}${slugPath}/`,
    shortUrl = id ? `${SITE_BASE}id/${id}` : pageUrl,
    revDateStr = formatDate(modified ?? created),
    revClause = revDateStr ? ` (rev. ${revDateStr})` : "",
    areaClause = areaLabel ? `: ${areaLabel}` : "",
    legalCitation = `${label}, in American Legal Digest${areaClause}${revClause}, ${iri} (CC BY 4.0).`,
    markdown = `[${label} — American Legal Digest](${iri})`,
    highwire = normalizeHighwireDate(modified ?? created),
    key = bibtexKey(slugPath, id),
    bibtex = [
      `@misc{${key},`,
      "  author = {{American Legal Digest}},",
      `  title = {{${escapeBibtex(label)}}},`,
      `  howpublished = {American Legal Digest${areaLabel ? ` (${escapeBibtex(areaLabel)})` : ""}},`,
      ...(highwire.year ? [`  year = {${highwire.year}},`] : []),
      `  url = {${iri}},`,
      "  note = {Permanent concept IRI; CC BY 4.0}",
      "}",
    ].join("\n"),
    metaTags: CitationMetaTag[] = [
      { content: label, name: "citation_title" },
      { content: "American Legal Digest", name: "citation_author" },
      { content: "American Legal Digest", name: "citation_journal_title" },
      ...(highwire.date
        ? [{ content: highwire.date, name: "citation_publication_date" }]
        : []),
      { content: pageUrl, name: "citation_public_url" },
      ...(areaLabel ? [{ content: areaLabel, name: "citation_keywords" }] : []),
    ];
  /* oxlint-enable eslint/sort-vars */

  return {
    bibtex,
    id,
    iri,
    legalCitation,
    markdown,
    metaTags,
    pageUrl,
    registered,
    shortUrl,
  };
}
