# American Legal Digest (`digest.law`): Agent Install Guide

This guide is written for an AI agent installing **American Legal Digest** on
behalf of its user (inside Claude Code, OpenAI Codex, Claude Desktop, Cursor,
Windsurf, or any MCP-capable host). `digest.law` is a free, open-access
(`CC BY 4.0`) remote MCP server and research skill for United States legal
doctrine, backed by retained public primary sources and build audit logs.

## 1. Connect the MCP Server

- **Endpoint**: `https://digest.law/mcp`
- **Transport**: Streamable HTTP (`POST`, JSON-RPC 2.0)
- **Authentication**: None — open public access, no API key or OAuth required

### Agents with a Plugin System (Claude Code & OpenAI Codex)

Install both the MCP server and the `american-legal-digest` research skill in
one step (then skip Step 2):

```text
/plugin marketplace add arthrod/digest-law-us
/plugin install digest-law@digest-law
```

```bash
codex plugin marketplace add arthrod/digest-law-us
codex plugin add digest-law@digest-law
```

### Any Client Reading a JSON `mcpServers` Config

Add to `.mcp.json` or your host's `mcpServers` object:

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

### Stdio-Only Desktop Hosts (`python3` or Docker)

If the host only spawns local stdio processes:

```json
{
  "mcpServers": {
    "digest-law": {
      "command": "python3",
      "args": ["/path/to/digest-law-us/mcp/digest_mcp.py"]
    }
  }
}
```

## 2. Install the Research Skill

The `american-legal-digest` skill teaches the six-step US legal verification
protocol (fetching full digests via `Accept: text/markdown`, verifying verbatim
quotes inside `…/sources/{slug}/`, checking `…/caselaw/`, `…/statutory/`, and
`…/audit/`, noting federal vs. state splits, and citing permanent `w3id.org`
IRIs):

```bash
npx skills add arthrod/digest-law-us
```

Or fetch the published skill directly from
`https://digest.law/.well-known/agent-skills/american-legal-digest/SKILL.md`.

## 3. Verify

Call `search_concepts` with `{"query": "proof of writings"}`: it must return the
`Proof of Writings` concept under `Evidence Law` with its `https://digest.law/…`
URL and permanent `https://w3id.org/digest-law/concept/…` IRI.

## If You Cannot Edit Configuration

Point the user to <https://digest.law/agents/> for copy-paste setup instructions
across Claude, ChatGPT, Cursor, Codex, Docker, and `curl`.
