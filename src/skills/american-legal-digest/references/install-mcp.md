# Installing & Connecting `digest.law` MCP

`digest.law` exposes a public, stateless, read-only MCP server over Streamable
HTTP. No API key, OAuth flow, or account is required.

- **Endpoint**: `https://digest.law/mcp`
- **Transport**: Streamable HTTP (`POST`, `application/json`)
- **Authentication**: None (`CC BY 4.0` open corpus)
- **Server card**: `https://digest.law/.well-known/mcp/server-card.json`
- **OpenAPI 3.1**: `https://digest.law/openapi.json`

## 1. Claude Code & OpenAI Codex (Plugin + Skill Together)

Install both the MCP server and the `american-legal-digest` research skill in a
single command:

```text
/plugin marketplace add arthrod/digest-law-us
/plugin install digest-law@digest-law
```

In OpenAI Codex CLI:

```bash
codex plugin marketplace add arthrod/digest-law-us
codex plugin add digest-law@digest-law
```

## 2. Standalone Agent Skill (`npx skills`)

Install the research skill into any compatible coding or research agent:

```bash
npx skills add arthrod/digest-law-us
```

## 3. JSON `mcpServers` Config (Cursor, Windsurf, VS Code, Zed, Generic Clients)

Add to `.mcp.json` or your client's `mcpServers` block:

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

## 4. Stdio Bridge (`python3` or Docker) for Stdio-Only Desktop Clients

For MCP hosts that launch local subprocesses over `stdin`/`stdout` rather than
connecting to remote HTTP servers directly, run `mcp/digest_mcp.py` (Python 3.10+
standard library only, zero `pip` packages):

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

Or via Docker from the repository root:

```bash
docker build -t digest-law-mcp -f mcp/Dockerfile .
docker run -i --rm digest-law-mcp
```

## 5. Smoke Test

Call `search_concepts` with `{"query": "best evidence writings"}` — it should
return `Proof of Writings` under `Evidence Law` with its `https://digest.law/…`
URL and permanent `https://w3id.org/digest-law/concept/…` IRI.
