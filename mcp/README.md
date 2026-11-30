# `digest_mcp.py` — Stdio MCP Bridge for `digest.law`

Most modern MCP hosts (Claude Code, OpenAI Codex, Cursor, Windsurf, Claude.ai,
ChatGPT) connect directly to **`https://digest.law/mcp`** over Streamable HTTP
with zero local dependencies:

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

For desktop clients or local MCP inspection harnesses that only launch `stdio`
subprocesses, `mcp/digest_mcp.py` bridges JSON-RPC 2.0 on `stdin`/`stdout` to
`https://digest.law/mcp` using only the Python 3.10+ standard library (zero
third-party packages, no API key required).

## Usage

### Python (`stdio`)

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

Override the upstream endpoint (for example, against `wrangler dev`) via
`DIGEST_LAW_MCP_URL`:

```bash
DIGEST_LAW_MCP_URL=http://127.0.0.1:8787/mcp python3 mcp/digest_mcp.py
```

### Docker (`stdio`)

Build from the repository root:

```bash
docker build -t digest-law-mcp -f mcp/Dockerfile .
docker run -i --rm digest-law-mcp
```

## Tests

```bash
python3 -m unittest mcp/test_digest_mcp.py
```
