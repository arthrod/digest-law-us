# American Legal Digest Plugin (`digest-law`)

Multi-vendor plugin for **Claude Code** and **OpenAI Codex** connecting your
agent to [`https://digest.law`](https://digest.law) — the American Legal Digest.

## What It Installs

1. **Remote MCP Server (`https://digest.law/mcp`)** — stateless Streamable HTTP,
   zero authentication, exposing `search_concepts`, `list_concepts`, and
   `get_concept` (with SKOS synonyms, area facets, pagination, and permanent
   `https://w3id.org/digest-law/concept/{id}` IRIs).
2. **`american-legal-digest` Research Skill** — anti-hallucination US legal
   research workflow teaching the agent to read digests via
   `Accept: text/markdown`, verify verbatim quotations in `…/sources/{slug}/`,
   check `…/caselaw/`, `…/statutory/`, and `…/audit/`, note federal vs. state
   splits, and cite permanent IRIs.

## Installation

### Claude Code

```text
/plugin marketplace add arthrod/digest-law-us
/plugin install digest-law@digest-law
```

### OpenAI Codex

```bash
codex plugin marketplace add arthrod/digest-law-us
codex plugin add digest-law@digest-law
```

### Standalone Skill (`npx skills`)

```bash
npx skills add arthrod/digest-law-us
```

## License

Code: Apache-2.0 / MIT. Digests and taxonomy metadata: CC BY 4.0
(`American Legal Digest — United States, https://w3id.org/digest-law/us/`).
