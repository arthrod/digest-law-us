"""Unit and contract tests for `mcp/digest_mcp.py`."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "mcp"))

import digest_mcp  # noqa: E402

SERVER_CARD = ROOT / "public/.well-known/mcp/server-card.json"
OPENAPI = ROOT / "public/openapi.json"


class DigestMcpTests(unittest.TestCase):
    def test_server_info_and_tools_match_published_server_card(self) -> None:
        card = json.loads(SERVER_CARD.read_text(encoding="utf-8"))
        init = digest_mcp.dispatch({"method": "initialize"}, {"endpoint": "https://digest.law/mcp"})
        self.assertEqual(init["serverInfo"]["name"], card["serverInfo"]["name"])
        self.assertEqual(init["serverInfo"]["version"], card["serverInfo"]["version"])

        listed = [t["name"] for t in digest_mcp.dispatch({"method": "tools/list"}, {})["tools"]]
        card_tools = [t["name"] for t in card["tools"]]
        self.assertEqual(listed, card_tools)

    def test_tool_input_properties_match_openapi_schemas(self) -> None:
        spec = json.loads(OPENAPI.read_text(encoding="utf-8"))
        schemas = spec["components"]["schemas"]
        mapping = {
            "search_concepts": "SearchConceptsArgs",
            "list_concepts": "ListConceptsArgs",
            "get_concept": "GetConceptArgs",
        }
        by_name = {t["name"]: t["inputSchema"] for t in digest_mcp.TOOLS}
        for tool_name, schema_name in mapping.items():
            self.assertEqual(
                set(by_name[tool_name]["properties"].keys()),
                set(schemas[schema_name]["properties"].keys()),
                tool_name,
            )

    def test_protocol_version_negotiation(self) -> None:
        for asked, expected in [
            ("2025-11-25", "2025-11-25"),
            ("2025-06-18", "2025-06-18"),
            ("2024-11-05", "2024-11-05"),
            ("1999-01-01", digest_mcp.DEFAULT_PROTOCOL_VERSION),
            (None, digest_mcp.DEFAULT_PROTOCOL_VERSION),
        ]:
            result = digest_mcp.dispatch(
                {"method": "initialize", "params": {"protocolVersion": asked}},
                {"endpoint": "https://digest.law/mcp"},
            )
            self.assertEqual(result["protocolVersion"], expected)

    def test_validation_rejects_unknown_tools_and_missing_args_before_network(self) -> None:
        called = False

        def fail_transport(*_args):  # noqa: ANN002
            nonlocal called
            called = True
            return {}

        with self.assertRaisesRegex(digest_mcp.InvalidParams, "Unknown tool: nope"):
            digest_mcp.dispatch(
                {"method": "tools/call", "params": {"name": "nope"}},
                {"endpoint": "https://digest.law/mcp"},
                transport=fail_transport,
            )

        with self.assertRaisesRegex(digest_mcp.InvalidParams, "requires a non-empty string 'query'"):
            digest_mcp.dispatch(
                {"method": "tools/call", "params": {"name": "search_concepts", "arguments": {}}},
                {"endpoint": "https://digest.law/mcp"},
                transport=fail_transport,
            )

        with self.assertRaisesRegex(digest_mcp.InvalidParams, "requires 'id' or 'route'"):
            digest_mcp.dispatch(
                {"method": "tools/call", "params": {"name": "get_concept", "arguments": {}}},
                {"endpoint": "https://digest.law/mcp"},
                transport=fail_transport,
            )

        self.assertFalse(called)

    def test_unknown_method_raises_method_not_found(self) -> None:
        with self.assertRaisesRegex(digest_mcp.MethodNotFound, "resources/list"):
            digest_mcp.dispatch({"method": "resources/list"}, {"endpoint": "https://digest.law/mcp"})

    def test_forwards_valid_tool_call_to_transport(self) -> None:
        captured: list[tuple[str, str, dict]] = []

        def fake_transport(endpoint: str, name: str, args: dict) -> dict:
            captured.append((endpoint, name, args))
            return {"content": [{"type": "text", "text": "{}"}], "isError": False}

        out = digest_mcp.dispatch(
            {
                "method": "tools/call",
                "params": {
                    "name": "search_concepts",
                    "arguments": {"query": "best evidence", "limit": 5},
                },
            },
            {"endpoint": "https://digest.law/mcp"},
            transport=fake_transport,
        )
        self.assertFalse(out["isError"])
        self.assertEqual(
            captured,
            [("https://digest.law/mcp", "search_concepts", {"query": "best evidence", "limit": 5})],
        )

    def test_malformed_requests_return_standard_jsonrpc_codes(self) -> None:
        non_obj = digest_mcp.handle_line("123", {"endpoint": "https://digest.law/mcp"})
        self.assertIsNotNone(non_obj)
        assert non_obj is not None
        self.assertEqual(non_obj["error"]["code"], -32600)

        bad_params = digest_mcp.handle_line(
            json.dumps({"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": []}),
            {"endpoint": "https://digest.law/mcp"},
        )
        self.assertIsNotNone(bad_params)
        assert bad_params is not None
        self.assertEqual(bad_params["error"]["code"], -32602)


if __name__ == "__main__":
    unittest.main()
