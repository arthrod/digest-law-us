# Corpus Anatomy, Provenance, and Concept Lifecycle

Every topic in the American Legal Digest is published as an auditable evidence
bundle rather than a standalone essay.

## 1. Routes Inside a Published Bundle

Given a digest at `https://digest.law/{route}/` (for example,
`https://digest.law/evidence-law/proof-of-writings/`):

| Route                      | Contents                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/{route}/`                | The ten-section doctrinal digest, SKOS synonyms (`also:` / `formerly:`), provenance strip, retained-source list (`S1`…`Sn`), and SKOS navigation rail.                                                   |
| `/{route}/sources/{slug}/` | Full preserved Markdown of a retained primary source, as fetched at build time. Sources exceeding ~200 KB continue at `/2/`, `/3/`, … with deterministic byte counts and SHA-256 hashes from `run.json`. |
| `/{route}/caselaw/`        | Deterministically derived table of judicial opinions retained in the bundle — or a _Documented Absence_ panel listing the exact search queries that ran when none were retainable.                       |
| `/{route}/statutory/`      | Deterministically derived table of constitutional, statutory, rule, or regulatory texts retained in the bundle — or a _Documented Absence_ panel.                                                        |
| `/{route}/audit/`          | Verbatim build and verification log (`_source_snippet_audit.md`) recording every search query, candidate URL, acceptance, rejection, and conversion failure.                                             |
| `/provenance/{route}.json` | Machine-readable `run.json` manifest (timestamps, probe channels, query counts, retained file SHA-256 digests). Pre-provenance bundles omit this route and declare `pre-provenance` on the digest strip. |

## 2. The Evidence Floor

A bundle publishes only when it retains the full text of **at least two
independent public legal sources** that clear automated and editorial gates.
Small areas on `digest.law` are small because candidate bundles below the
evidence floor were purged rather than padded.

## 3. Permanent Concept Identity (`w3id.org` & `/id/{id}`)

Every concept (both published digest leaves and grouping taxonomy headings) has
a permanent 32-hex UUIDv4-derived identifier in `src/data/concept-ids.json`:

- **Canonical IRI**: `https://w3id.org/digest-law/concept/{id}`
- **Direct resolver**: `https://digest.law/id/{id}`
  - `301 Moved Permanently` → current page URL (`/{route}/`) for an active concept, or surviving page URL (`/{survivor}/`) when duplicate taxonomy nodes were merged
  - `410 Gone` → retired/tombstoned concept that no longer clears the floor or was withdrawn
  - `404 Not Found` → unknown concept identifier
- **Bulk maps**:
  - `https://digest.law/id-map.json` — compact JSON lookup of every live, merged, and retired ID
  - `https://digest.law/skos.jsonld` — full W3C SKOS `ConceptScheme` graph (`broader`, `narrower`, `related`, EuroVoc/FOLIO/LIST/SALI/West 1914 mappings)
