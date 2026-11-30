/**
 * The published server card, Official MCP Registry manifest, and OpenAPI spec
 * must describe the server that actually runs.
 */
import { describe, expect, test } from "bun:test";

import { handleMcp } from "./mcp";

interface Card {
  serverInfo: { name: string; version: string };
  tools: { name: string }[];
  transport: { endpoint: string; type: string };
}

interface RegistryManifest {
  remotes: { type: string; url: string }[];
  version: string;
}

interface OpenApiDoc {
  components: {
    schemas: Record<string, { properties?: Record<string, unknown> }>;
  };
  info: { version: string };
  openapi: string;
  paths: Record<string, unknown>;
}

const card = (await Bun.file(
    new URL("../public/.well-known/mcp/server-card.json", import.meta.url)
  ).json()) as Card,
  openapi = (await Bun.file(
    new URL("../public/openapi.json", import.meta.url)
  ).json()) as OpenApiDoc,
  registry = (await Bun.file(
    new URL("../server.json", import.meta.url)
  ).json()) as RegistryManifest;

async function live(method: string): Promise<Record<string, unknown>> {
  const response = await handleMcp(
    new Request("https://digest.law/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params: {} }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }),
    {
      ASSETS: {
        fetch: () => Promise.resolve(new Response("{}", { status: 404 })),
      },
    }
  );
  return ((await response.json()) as { result: Record<string, unknown> })
    .result;
}

describe("server card, server.json, and openapi.json parity", () => {
  test("lists exactly the tools tools/list returns", async () => {
    const schemaByTool: Record<string, string> = {
        get_concept: "GetConceptArgs",
        list_concepts: "ListConceptsArgs",
        search_concepts: "SearchConceptsArgs",
      },
      { tools } = (await live("tools/list")) as {
        tools: {
          inputSchema: { properties: Record<string, unknown> };
          name: string;
        }[];
      };
    expect(card.tools.map((tool) => tool.name).toSorted()).toEqual(
      tools.map((tool) => tool.name).toSorted()
    );

    for (const tool of tools) {
      /* oxlint-disable eslint/sort-vars -- openApiProps reads schemaName (TDZ) */
      const schemaName = schemaByTool[tool.name] ?? "",
        openApiProps = Object.keys(
          openapi.components.schemas[schemaName]?.properties ?? {}
        ).toSorted(),
        workerProps = Object.keys(tool.inputSchema.properties).toSorted();
      /* oxlint-enable eslint/sort-vars */
      expect(openApiProps).toEqual(workerProps);
    }
  });

  test("names the server and version initialize reports across all manifests", async () => {
    const { serverInfo } = (await live("initialize")) as {
      serverInfo: { name: string; version: string };
    };
    expect(card.serverInfo.name).toBe(serverInfo.name);
    expect(card.serverInfo.version).toBe(serverInfo.version);
    expect(registry.version).toBe(serverInfo.version);
    expect(openapi.info.version).toBe(serverInfo.version);
    expect(openapi.openapi).toBe("3.1.0");
  });

  test("points at the production endpoint over streamable HTTP", () => {
    expect(card.transport).toEqual({
      endpoint: "https://digest.law/mcp",
      type: "streamable-http",
    });
    expect(registry.remotes).toEqual([
      {
        type: "streamable-http",
        url: "https://digest.law/mcp",
      },
    ]);
  });
});
