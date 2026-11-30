/**
 * WebMCP (https://webmachinelearning.github.io/webmcp/): offers digest.law's
 * read-only MCP tools to a browser agent through document.modelContext
 * (navigator.modelContext, the name Chrome 150 deprecated, where that is all
 * there is).
 * Every tool is a tools/call to POST /mcp, so what a tool does lives in one
 * place (worker/mcp.ts). Browsers without WebMCP skip all of it and send
 * nothing.
 *
 * Every page loads this file (Layout.astro), and it ships with the root
 * Worker: a change here is a root-only deploy, not a rebuild. The tools must
 * match /mcp's tools/list; worker/webmcp.test.ts compares them.
 */
/* oxlint-disable unicorn/consistent-function-scoping -- a classic script: a function outside the IIFE would be a global */
(() => {
  const annotations = {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    argumentsOf = (args) =>
      typeof args === "string" ? JSON.parse(args) : (args ?? {}),
    asError = (text) => ({
      content: [{ text, type: "text" }],
      isError: true,
    }),
    call = async (name, args, signal) => {
      try {
        const response = await fetch("/mcp", {
            body: JSON.stringify({
              id: 1,
              jsonrpc: "2.0",
              method: "tools/call",
              params: { arguments: argumentsOf(args), name },
            }),
            headers: {
              accept: "application/json, text/event-stream",
              "content-type": "application/json",
            },
            method: "POST",
            signal,
          }),
          // oxlint-disable-next-line eslint/sort-vars -- reply reads response (TDZ)
          reply = await response.json();
        if (reply?.result) {
          return reply.result;
        }
        return asError(reply?.error?.message ?? `HTTP ${response.status}`);
      } catch (error) {
        return asError(`The request to /mcp failed: ${String(error)}`);
      }
    },
    context = document.modelContext ?? navigator.modelContext,
    kindEnum = ["area", "container", "digest"],
    limit = { default: 20, maximum: 50, minimum: 1, type: "integer" },
    page = { default: 1, minimum: 1, type: "integer" },
    registerOne = async (target, each) => {
      try {
        await target.registerTool(each);
      } catch {
        // Already registered by an earlier page of this visit.
      }
    },
    tool = (name, description, inputSchema) => ({
      annotations,
      description,
      execute: (args, options) => call(name, args, options?.signal),
      inputSchema,
      name,
    }),
    tools = [
      tool(
        "search_concepts",
        "Search the concept catalog across labels, SKOS synonyms, and routes (word-boundary tokens in any order, quoted phrases, prefix*, NEARn, OR, and NOT/-term; ranked by relevance). Returns matching concepts with total count, pagination, and area facets. Does not search full digest prose.",
        {
          properties: {
            area: {
              description:
                "Optional route prefix filter, e.g. evidence-law or contract-law.",
              type: "string",
            },
            include_retired: {
              default: false,
              description: "Include tombstoned concepts. Off by default.",
              type: "boolean",
            },
            kind: {
              description:
                "Optional node kind filter: digest (published digest), container (grouping heading), or area (top-level area).",
              enum: kindEnum,
              type: "string",
            },
            limit,
            page,
            query: {
              description:
                'Words, "exact phrases", prefix*, NEARn, OR, -excluded terms, or a concept IRI/id.',
              type: "string",
            },
            substring: {
              default: false,
              description:
                "Match query as a raw folded substring instead of word-boundary tokens.",
              type: "boolean",
            },
          },
          required: ["query"],
          type: "object",
        }
      ),
      tool(
        "list_concepts",
        "List concepts in catalog order, optionally limited to one area (the first path segment, or a longer route prefix) or node kind.",
        {
          properties: {
            area: {
              description: "Route prefix, e.g. evidence-law.",
              type: "string",
            },
            include_retired: { default: false, type: "boolean" },
            kind: {
              description:
                "Optional node kind filter: area, container, or digest.",
              enum: kindEnum,
              type: "string",
            },
            limit,
            page,
          },
          type: "object",
        }
      ),
      tool(
        "get_concept",
        "Fetch one concept by its 32-character hex id, dashed UUID, w3id IRI, digest.law URL, taxonomy URN, or current route. Returns the page URL and the permanent concept IRI.",
        {
          properties: {
            id: {
              description:
                "32 lowercase hex concept id, dashed UUID, or w3id/digest.law concept URL.",
              type: "string",
            },
            route: {
              description:
                "Current route, page URL, legacy w3id URL, or urn:legal-taxonomy:issue:... URN.",
              type: "string",
            },
          },
          type: "object",
        }
      ),
    ];

  if (!context) {
    return;
  }
  if (typeof context.registerTool === "function") {
    for (const each of tools) {
      registerOne(context, each);
    }
  } else if (typeof context.provideContext === "function") {
    try {
      context.provideContext({ tools });
    } catch {
      // An older draft of the API with another shape: leave it.
    }
  }
})();
