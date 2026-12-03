# digest.law — American Legal Digest (United States)

The public site and agent surface for the **American Legal Digest**: open,
source-grounded digests of United States legal doctrine, machine-researched
from free public sources, machine-reviewed, and published with every retained
source and every search log attached.

- **Site:** https://digest.law
- **Agents & MCP guide:** https://digest.law/agents/
- **MCP endpoint (Streamable HTTP, zero auth):** `https://digest.law/mcp`
- **Permanent concept IRIs:** `https://w3id.org/digest-law/concept/{id}` (scheme: https://w3id.org/digest-law/us/)
- **Machine-readable scheme:** https://digest.law/skos.jsonld · https://digest.law/id-map.json · https://digest.law/openapi.json · https://digest.law/llms.txt

## What is published

Every digest bundle is one researched legal concept:

| Piece                        | URL                                                              |
| ---------------------------- | ---------------------------------------------------------------- |
| The digest                   | `/{area}/…/{topic}/`                                             |
| Retained sources (full text) | `/{area}/…/{topic}/sources/{slug}/` (+ `/2/…/n/` for long texts) |
| Audit trail (build log)      | `/{area}/…/{topic}/audit/`                                       |
| Tables of authorities        | `/{area}/…/{topic}/caselaw/` · `…/statutory/`                    |
| Provenance manifest          | `/provenance/{area}/…/{topic}.json`                              |
| Permanent concept IRI        | `https://w3id.org/digest-law/concept/{id}` → `/id/{id}`          |

## Connect an AI agent in one step

`digest.law` requires **no API key, login, or OAuth**. Install both the remote
MCP server (`https://digest.law/mcp`) and the `american-legal-digest`
anti-hallucination research skill together:

```text
# Claude Code
/plugin marketplace add arthrod/digest-law-us
/plugin install digest-law@digest-law
```

```bash
# OpenAI Codex CLI
codex plugin marketplace add arthrod/digest-law-us
codex plugin add digest-law@digest-law

# Standalone skill for any coding/research agent
npx skills add arthrod/digest-law-us
```

Or add to `.mcp.json` / `mcpServers`:

```json
{
  "mcpServers": {
    "digest-law": {
      "type": "http",
      "url": "https://digest.law/mcp"
    }
  }
}
```

For stdio-only desktop clients, run `python3 mcp/digest_mcp.py` (Python 3.10+
stdlib only) or `docker build -t digest-law-mcp -f mcp/Dockerfile .` (see
[`mcp/README.md`](mcp/README.md) and [`llms-install.md`](llms-install.md)).

## Architecture

Astro static site + Cloudflare Worker (`worker/index.ts`):

- **Content collections** (`src/content.config.ts`) glob-load the corpus:
  digests (SKOS `legal_issue` frontmatter), audits, caselaw/statutory indexes,
  and `run.json` provenance manifests.
- **Sources** (~372 MB of retained markdown, single files up to 12.5 MB) never
  enter the content-layer store: a custom loader (`src/loaders/sources.ts`)
  records metadata + chunk offsets only, and each source page renders its own
  ≤200 KB slice at build time (`src/lib/render-md.ts`).
- **Search** combines Pagefind full-text fragments (`area` and `kind` filters,
  weighted SKOS synonyms) with instant `/mcp` concept and permanent-IRI
  resolution (`src/scripts/search-page.ts`), Unicode folding (`src/lib/fold.ts`),
  legal citation tokenization + boolean/proximity query parsing
  (`src/lib/textsearch.ts`), and zero-regex post-search reader highlighting
  (`src/lib/highlight.ts`, `src/scripts/reader-highlight.ts`).
- **Design tokens** (`src/styles/theme.css`) use near-monochrome ink on paper,
  one accent (Michigan blue `#00274c`) marking documents we hold, WCAG 2.2 AA
  contrast, and a first-class `@media print` stylesheet.
- **JS is opt-in**: every digest, source, audit, and area tree is readable with
  JS disabled.

## SKOS & Permanent Identity

Every corpus concept (both published digests and grouping headings) has a
minted 32-hex identifier in `src/data/concept-ids.json` with public IRI
`https://w3id.org/digest-law/concept/{id}` (`GET /id/{id}` answers `301` to the
active route `/{route}/` or surviving route `/{survivor}/`, and `410` for
retired concepts). Every digest embeds `skos:Concept` + `schema.org/Article`
JSON-LD, Highwire/Zotero `citation_*` meta tags, and a visible citation rail
with BibTeX and Markdown copy actions.

## Discovery & Markdown Negotiation

- **MCP (`POST /mcp`)**: `search_concepts` (multi-word/phrase/prefix/`NEARn`/`OR`/`NOT`, ranked, paginated, with `facets.areas`), `list_concepts`, and `get_concept` (accepts hex IDs, UUIDs, `w3id.org` IRIs, `/id/…` URLs, taxonomy URNs, or routes). Rate-limited at 60 req/60s per IP (`MCP_RATE_LIMITER`).
- **Markdown (`Accept: text/markdown`)**: any page converts on the edge via Workers AI `toMarkdown()` with YAML frontmatter, absolute URLs, JSON-LD, and `x-markdown-tokens` (`worker/markdown.ts`, 60 req/60s per IP via `MARKDOWN_RATE_LIMITER`).
- **WebMCP (`public/webmcp.js`)**: registers the same three read-only tools on `document.modelContext` in WebMCP-capable browsers.
- **Discovery files**: `/.well-known/api-catalog` (RFC 9727), `/.well-known/mcp/server-card.json`, `/.well-known/agent-skills/index.json`, `/.well-known/glama.json`, `/openapi.json`, `/llms.txt`, `/rss.xml`, and RFC 8288 `Link` headers on HTML responses.

## Building & Testing

The full production corpus lives in a sibling checkout (`../key-digest-runner/key_digest`), while `fixtures/corpus/` provides a committed public-domain sample corpus for local builds and CI:

```sh
pnpm install --frozen-lockfile
pnpm test                                                          # Bun unit & Worker tests
python3 -m unittest mcp/test_digest_mcp.py                         # Python stdio bridge tests
CORPUS_DIR=fixtures/corpus PURGE_DIR=fixtures/purge pnpm run build # Sample end-to-end build
CORPUS_DIR=/path/to/key_digest pnpm run build                      # Full corpus build (24 GB heap)
pnpm run deploy                                                    # ids:check + shard deploy
```

## Licensing & Citation

Digest text and taxonomy metadata: [Creative Commons Attribution 4.0 International (`CC BY 4.0`)](https://creativecommons.org/licenses/by/4.0/). Retained sources: public domain or as-licensed by their issuing authority (17 U.S.C. § 105; _Georgia v. Public.Resource.Org_, 590 U.S. 255 (2020)). Site code: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) (`LICENSE-CODE`; AstroPaper base MIT notice in `LICENSE-THEME`). Machine-readable citation metadata is in [`CITATION.cff`](CITATION.cff).

Digests are machine-generated and machine-reviewed, not reviewed by a lawyer. They map doctrine and authorities — they are **not legal advice**.

> American Legal Digest — United States. https://w3id.org/digest-law/us/ (CC BY 4.0).

**Maintainer:** Arthur S. Rodrigues — [@arthrod](https://github.com/arthrod)
