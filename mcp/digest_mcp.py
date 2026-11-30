#!/usr/bin/env python3
"""American Legal Digest (`digest.law`) MCP server over stdio.

Zero-dependency Python 3.10+ stdio bridge to the public Streamable HTTP MCP
endpoint at `https://digest.law/mcp`. No API key or account is required.

`initialize`, `ping`, and `tools/list` answer locally from the canonical tool
surface; `tools/call` validates the tool name locally and forwards the JSON-RPC
call over HTTPS with redirects disabled (`NoRedirect`).
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any

SERVER_NAME = "digest-law"
SERVER_TITLE = "American Legal Digest"
VERSION = "1.1.0"
DEFAULT_ENDPOINT = "https://digest.law/mcp"

PROTOCOL_VERSIONS = (
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
)
DEFAULT_PROTOCOL_VERSION = "2025-11-25"

INSTRUCTIONS = (
    "Read-only access to the American Legal Digest concept catalog. "
    "Use search_concepts to match words, phrases, prefixes (term*), proximity (NEAR3), "
    "or exclusions (-term / NOT) across topic labels, SKOS synonyms, and routes "
    "(ranked by relevance, with area facets and pagination); "
    "list_concepts to browse an area; and get_concept to resolve a concept id, UUID, "
    "w3id IRI, URL, URN, or route to its page and permanent IRI. "
    "To read the full digest or a retained source as markdown, fetch its url with "
    "Accept: text/markdown. Digests are a map of doctrine pointing at authorities, "
    "not legal advice."
)

ANNOTATIONS = {
    "destructiveHint": False,
    "idempotentHint": True,
    "openWorldHint": False,
    "readOnlyHint": True,
}

TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "search_concepts",
        "annotations": ANNOTATIONS,
        "description": (
            "Search the concept catalog across labels, SKOS synonyms, and routes "
            "(word-boundary tokens in any order, quoted phrases, prefix*, NEARn, OR, "
            "and NOT/-term; ranked by relevance). Returns matching concepts with total "
            "count, pagination, and area facets. Does not search full digest prose."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["query"],
            "properties": {
                "area": {
                    "type": "string",
                    "description": "Optional route prefix filter, e.g. evidence-law or contract-law.",
                },
                "include_retired": {
                    "type": "boolean",
                    "default": False,
                    "description": "Include tombstoned concepts. Off by default.",
                },
                "kind": {
                    "type": "string",
                    "enum": ["area", "container", "digest"],
                    "description": (
                        "Optional node kind filter: digest (published digest), "
                        "container (grouping heading), or area (top-level area)."
                    ),
                },
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
                "page": {"type": "integer", "minimum": 1, "default": 1},
                "query": {
                    "type": "string",
                    "description": 'Words, "exact phrases", prefix*, NEARn, OR, -excluded terms, or a concept IRI/id.',
                },
                "substring": {
                    "type": "boolean",
                    "default": False,
                    "description": "Match query as a raw folded substring instead of word-boundary tokens.",
                },
            },
        },
    },
    {
        "name": "list_concepts",
        "annotations": ANNOTATIONS,
        "description": (
            "List concepts in catalog order, optionally limited to one area "
            "(the first path segment, or a longer route prefix) or node kind."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "area": {"type": "string", "description": "Route prefix, e.g. evidence-law."},
                "include_retired": {"type": "boolean", "default": False},
                "kind": {
                    "type": "string",
                    "enum": ["area", "container", "digest"],
                    "description": "Optional node kind filter: area, container, or digest.",
                },
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
                "page": {"type": "integer", "minimum": 1, "default": 1},
            },
        },
    },
    {
        "name": "get_concept",
        "annotations": ANNOTATIONS,
        "description": (
            "Fetch one concept by its 32-character hex id, dashed UUID, w3id IRI, "
            "digest.law URL, taxonomy URN, or current route. Returns the page URL and "
            "the permanent concept IRI."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "32 lowercase hex concept id, dashed UUID, or w3id/digest.law concept URL.",
                },
                "route": {
                    "type": "string",
                    "description": "Current route, page URL, legacy w3id URL, or urn:legal-taxonomy:issue:... URN.",
                },
            },
        },
    },
)

KNOWN_TOOLS = frozenset(tool["name"] for tool in TOOLS)


class MethodNotFound(Exception):
    """JSON-RPC -32601."""


class InvalidParams(Exception):
    """JSON-RPC -32602."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuse unexpected HTTP redirects on the JSON-RPC POST endpoint."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001, D102
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def validate_arguments(name: str, arguments: Any) -> dict[str, Any]:
    """Validate basic argument contracts before touching the network."""
    if arguments is None:
        args: dict[str, Any] = {}
    elif isinstance(arguments, dict):
        args = arguments
    else:
        raise InvalidParams("arguments must be a JSON object")

    if name == "search_concepts":
        query = args.get("query")
        if not isinstance(query, str) or not query.strip():
            raise InvalidParams("search_concepts requires a non-empty string 'query'")
    elif name == "get_concept":
        ident = args.get("id")
        route = args.get("route")
        if not ((isinstance(ident, str) and ident.strip()) or (isinstance(route, str) and route.strip())):
            raise InvalidParams("get_concept requires 'id' or 'route'")
    return args


def post_rpc(endpoint: str, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Forward a validated `tools/call` request to the remote Streamable HTTP MCP endpoint."""
    payload = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "accept": "application/json",
            "content-type": "application/json",
            "user-agent": f"digest-law-mcp-stdio/{VERSION}",
        },
    )
    try:
        with OPENER.open(req, timeout=60) as resp:
            envelope = json.load(resp)
    except urllib.error.HTTPError as error:
        raw_body = error.read().decode("utf-8", "replace")
        try:
            err_env = json.loads(raw_body)
            err_obj = err_env.get("error") if isinstance(err_env, dict) else None
            if isinstance(err_obj, dict) and isinstance(err_obj.get("message"), str):
                if err_obj.get("code") == -32602:
                    raise InvalidParams(err_obj["message"]) from error
                return {
                    "content": [{"type": "text", "text": err_obj["message"]}],
                    "isError": True,
                }
        except json.JSONDecodeError:
            pass
        raise RuntimeError(f"HTTP {error.code}: {raw_body}") from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"network error contacting {endpoint}: {error.reason}") from error
    except json.JSONDecodeError as error:
        raise RuntimeError(f"invalid JSON from {endpoint}: {error}") from error

    if not isinstance(envelope, dict):
        raise RuntimeError("malformed JSON-RPC response from remote MCP server")
    if "error" in envelope and envelope["error"]:
        err = envelope["error"]
        message = err.get("message", "remote MCP error")
        if err.get("code") == -32602:
            raise InvalidParams(message)
        raise RuntimeError(message)

    result = envelope.get("result")
    if not isinstance(result, dict):
        raise RuntimeError("malformed JSON-RPC response from remote MCP server")
    return result


def _dict_params(request: dict[str, Any]) -> dict[str, Any]:
    raw_params = request.get("params")
    if raw_params is None:
        return {}
    if not isinstance(raw_params, dict):
        raise InvalidParams("params must be a JSON object")
    return raw_params


def dispatch(request: dict[str, Any], settings: dict[str, Any], transport=post_rpc) -> dict[str, Any]:
    """Dispatch a single JSON-RPC 2.0 request."""
    method = request.get("method", "")
    if not isinstance(method, str) or not method:
        raise InvalidParams("method must be a non-empty string")
    if method == "initialize":
        asked = _dict_params(request).get("protocolVersion")
        version = asked if asked in PROTOCOL_VERSIONS else DEFAULT_PROTOCOL_VERSION
        return {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {
                "name": SERVER_NAME,
                "title": SERVER_TITLE,
                "version": VERSION,
            },
            "instructions": INSTRUCTIONS,
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": list(TOOLS)}
    if method == "tools/call":
        params = _dict_params(request)
        name = params.get("name", "")
        if not isinstance(name, str) or name not in KNOWN_TOOLS:
            raise InvalidParams(f"Unknown tool: {name}")
        args = validate_arguments(name, params.get("arguments"))
        return transport(settings["endpoint"], name, args)
    raise MethodNotFound(f"Method not found: {method}")


def handle_line(line: str, settings: dict[str, Any], transport=post_rpc) -> dict[str, Any] | None:
    """Process one JSON-RPC line from stdin; return response dict or None for notifications."""
    try:
        request = json.loads(line)
    except json.JSONDecodeError as error:
        return {
            "jsonrpc": "2.0",
            "id": None,
            "error": {"code": -32700, "message": f"Parse error: {error}"},
        }
    if not isinstance(request, dict):
        return {
            "jsonrpc": "2.0",
            "id": None,
            "error": {"code": -32600, "message": "Invalid Request: expected a JSON object"},
        }
    if "id" not in request:
        return None
    try:
        result = dispatch(request, settings, transport=transport)
        return {"jsonrpc": "2.0", "id": request["id"], "result": result}
    except MethodNotFound as error:
        return {
            "jsonrpc": "2.0",
            "id": request["id"],
            "error": {"code": -32601, "message": str(error)},
        }
    except InvalidParams as error:
        return {
            "jsonrpc": "2.0",
            "id": request["id"],
            "error": {"code": -32602, "message": str(error)},
        }
    except Exception as error:  # noqa: BLE001
        return {
            "jsonrpc": "2.0",
            "id": request["id"],
            "error": {"code": -32603, "message": str(error)},
        }


def main() -> None:
    if sys.stdin.isatty():
        sys.exit(
            "digest_mcp.py speaks MCP JSON-RPC 2.0 over stdin/stdout. "
            "Configure it in your MCP client or see https://digest.law/agents/."
        )
    settings = {
        "endpoint": os.environ.get("DIGEST_LAW_MCP_URL", DEFAULT_ENDPOINT).strip() or DEFAULT_ENDPOINT,
    }
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        body = handle_line(line, settings)
        if body is not None:
            print(json.dumps(body, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
