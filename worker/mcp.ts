/**
 * Public MCP server for the American Legal Digest.
 *
 * Stateless Streamable HTTP: POST a JSON-RPC message, get a JSON response.
 * Read-only. The concept catalog is the static `/mcp-catalog.json` asset.
 * Rate-limited per client IP via the Workers rate-limit binding, same cap as
 * Live Contracts (60 requests / 60 seconds). The binding is optional so a
 * local `wrangler dev` without it still answers.
 */

import {
  findConcept,
  listConcepts,
  searchConceptsPage,
} from "../src/lib/mcp-catalog";
import type {
  Catalog,
  CatalogConcept,
  ConceptKind,
} from "../src/lib/mcp-catalog";

const ANNOTATIONS = {
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
    readOnlyHint: true,
  },
  CONCEPT_IRI = "https://w3id.org/digest-law/concept/",
  CORS = {
    "Access-Control-Allow-Headers":
      "content-type, mcp-session-id, mcp-protocol-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Max-Age": "86400",
  },
  DEFAULT_PROTOCOL_VERSION = "2025-11-25",
  /**
   * RFC 8288 relations sent on every HTML response, same set as
   * live-contracts: the RFC 9727 API catalog, the MCP server card, and the
   * sitemap. The catalog body is a static asset (public/.well-known/).
   */
  DISCOVERY_LINKS = [
    {
      rel: "api-catalog",
      value:
        '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
    },
    {
      rel: "service-desc",
      value:
        '</.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"',
    },
    {
      rel: "sitemap",
      value: '</sitemap-index.xml>; rel="sitemap"; type="application/xml"',
    },
  ],
  INSTRUCTIONS =
    "Read-only access to the American Legal Digest concept catalog. " +
    "Use search_concepts to match words, phrases, prefixes (term*), proximity (NEAR3), or exclusions (-term / NOT) across topic labels, SKOS synonyms, and routes (ranked by relevance, with area facets and pagination); " +
    "list_concepts to browse an area; and get_concept to resolve a concept id, UUID, w3id IRI, URL, URN, or route to its page and permanent IRI. " +
    "To read the full digest or a retained source as markdown, fetch its url with Accept: text/markdown. " +
    "Digests are a map of doctrine pointing at authorities, not legal advice.",
  KINDS = ["area", "container", "digest"] as const,
  PROTOCOL_VERSIONS = new Set([
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
  ]),
  SERVER_INFO = {
    name: "digest-law",
    title: "American Legal Digest",
    version: "1.1.0",
  },
  SITE = "https://digest.law",
  TOOLS = [
    {
      annotations: ANNOTATIONS,
      description:
        "Search the concept catalog across labels, SKOS synonyms, and routes (word-boundary tokens in any order, quoted phrases, prefix*, NEARn, OR, and NOT/-term; ranked by relevance). Returns matching concepts with total count, pagination, and area facets. Does not search full digest prose.",
      inputSchema: {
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
            enum: ["area", "container", "digest"],
            type: "string",
          },
          limit: { default: 20, maximum: 50, minimum: 1, type: "integer" },
          page: { default: 1, minimum: 1, type: "integer" },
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
      },
      name: "search_concepts",
    },
    {
      annotations: ANNOTATIONS,
      description:
        "List concepts in catalog order, optionally limited to one area (the first path segment, or a longer route prefix) or node kind.",
      inputSchema: {
        properties: {
          area: {
            description: "Route prefix, e.g. evidence-law.",
            type: "string",
          },
          include_retired: { default: false, type: "boolean" },
          kind: {
            description:
              "Optional node kind filter: area, container, or digest.",
            enum: ["area", "container", "digest"],
            type: "string",
          },
          limit: { default: 20, maximum: 50, minimum: 1, type: "integer" },
          page: { default: 1, minimum: 1, type: "integer" },
        },
        type: "object",
      },
      name: "list_concepts",
    },
    {
      annotations: ANNOTATIONS,
      description:
        "Fetch one concept by its 32-character hex id, dashed UUID, w3id IRI, digest.law URL, taxonomy URN, or current route. Returns the page URL and the permanent concept IRI.",
      inputSchema: {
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
      },
      name: "get_concept",
    },
  ];

/** Most messages one POST may carry; one POST spends one rate-limit token. */
// oxlint-disable-next-line eslint/one-var -- exported, so it cannot join the private list above
export const MAX_BATCH = 10;

export interface RateLimit {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
}

export interface McpEnv {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  MCP_RATE_LIMITER?: RateLimit;
}

type Json = Record<string, unknown>;

// oxlint-disable-next-line eslint/one-var -- err follows the exported interfaces and the Json type
const err = (id: unknown, code: number, message: string): Json => ({
    error: { code, message },
    id: id ?? null,
    jsonrpc: "2.0",
  }),
  ok = (id: unknown, result: Json): Json => ({
    id: id ?? null,
    jsonrpc: "2.0",
    result,
  });

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function textArg(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).trim();
}

function flag(value: unknown): boolean {
  return value === true || value === "true" || value === "1";
}

function kindArg(value: unknown): ConceptKind | undefined {
  const raw = textArg(value).toLowerCase();
  return (KINDS as readonly string[]).includes(raw)
    ? (raw as ConceptKind)
    : undefined;
}

export function negotiateProtocolVersion(requested: unknown): string {
  const asked = textArg(requested);
  return PROTOCOL_VERSIONS.has(asked) ? asked : DEFAULT_PROTOCOL_VERSION;
}

let catalogPromise: Promise<Catalog | null> | null = null;

/** Test seam. The catalog is cached for the life of the isolate. */
export function resetMcpCatalogCache(): void {
  catalogPromise = null;
}

function isCatalog(value: unknown): value is Catalog {
  if (!value || typeof value !== "object") {
    return false;
  }
  const catalog = value as Catalog;
  return catalog.version === 1 && Array.isArray(catalog.concepts);
}

async function fetchCatalog(
  request: Request,
  env: McpEnv
): Promise<Catalog | null> {
  try {
    const response = await env.ASSETS.fetch(
      new Request(new URL("/mcp-catalog.json", request.url), { method: "GET" })
    );
    if (!response.ok) {
      return null;
    }
    // oxlint-disable-next-line eslint/one-var -- parsed only after response.ok
    const body: unknown = await response.json();
    return isCatalog(body) ? body : null;
  } catch {
    return null;
  }
}

export async function loadCatalog(
  request: Request,
  env: McpEnv
): Promise<Catalog | null> {
  catalogPromise ??= fetchCatalog(request, env);
  const catalog = await catalogPromise;
  if (!catalog) {
    catalogPromise = null;
  }
  return catalog;
}

function present(concept: CatalogConcept): Json {
  return {
    id: concept.id,
    iri: `${CONCEPT_IRI}${concept.id}`,
    label: concept.label,
    retired: concept.retired,
    route: concept.route,
    url: `${SITE}/${concept.route}/`,
    ...(concept.kind ? { kind: concept.kind } : {}),
    ...(concept.altLabels?.length ? { alt_labels: concept.altLabels } : {}),
    ...(concept.definition ? { definition: concept.definition } : {}),
    ...(concept.successor
      ? {
          successor: concept.successor,
          successor_url: `${SITE}/${concept.successor}/`,
        }
      : {}),
  };
}

function callTool(catalog: Catalog, name: string, args: Json): Json | null {
  if (name === "search_concepts") {
    const query = textArg(args.query);
    if (!query) {
      throw new Error("query is required");
    }
    // oxlint-disable-next-line eslint/one-var -- search runs only after query is validated
    const pageNum = clampInt(args.page, 1, 100_000, 1),
      result = searchConceptsPage(catalog, {
        area: textArg(args.area),
        includeRetired: flag(args.include_retired),
        kind: kindArg(args.kind),
        limit: clampInt(args.limit, 1, 50, 20),
        page: pageNum,
        query,
        substring: flag(args.substring),
      });
    return {
      count: result.items.length,
      facets: result.facets,
      items: result.items.map(present),
      page: pageNum,
      ...(result.pinned ? { pinned: present(result.pinned) } : {}),
      total: result.total,
    };
  }
  if (name === "list_concepts") {
    const pageNum = clampInt(args.page, 1, 100_000, 1),
      // oxlint-disable-next-line eslint/sort-vars -- result depends on pageNum
      result = listConcepts(catalog, {
        area: textArg(args.area),
        includeRetired: flag(args.include_retired),
        kind: kindArg(args.kind),
        limit: clampInt(args.limit, 1, 50, 20),
        page: pageNum,
      });
    return {
      count: result.items.length,
      items: result.items.map(present),
      page: pageNum,
      total: result.total,
    };
  }
  if (name === "get_concept") {
    const concept = findConcept(catalog, {
      id: textArg(args.id),
      route: textArg(args.route),
    });
    return concept ? present(concept) : null;
  }
  throw new Error(`unknown tool: ${name}`);
}

function handleToolsCall(
  id: unknown,
  params: Json | undefined,
  catalog: Catalog | null
): Json {
  if (!catalog) {
    return ok(id, {
      content: [{ text: "Concept catalog is unavailable.", type: "text" }],
      isError: true,
    });
  }
  const args = (params?.arguments as Json | undefined) ?? {},
    name = textArg(params?.name);
  try {
    const data = callTool(catalog, name, args);
    if (data === null) {
      return ok(id, {
        content: [
          {
            text: "No concept found for that id or route. Pass a 32-hex id, w3id IRI, or use search_concepts first.",
            type: "text",
          },
        ],
        isError: true,
      });
    }
    return ok(id, {
      content: [{ text: JSON.stringify(data, null, 2), type: "text" }],
      structuredContent: data,
    });
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    return ok(id, {
      content: [{ text: `Error: ${messageText}`, type: "text" }],
      isError: true,
    });
  }
}

function handleMessage(message: unknown, catalog: Catalog | null): Json | null {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return err(null, -32_600, "Invalid Request");
  }
  // oxlint-disable-next-line eslint/one-var -- destructured only once message is known to be an object
  const { id, method, params } = message as {
    id?: unknown;
    method?: unknown;
    params?: Json;
  };
  if (typeof method !== "string" || !method) {
    return err(id, -32_600, "Invalid Request");
  }
  if (method === "initialize") {
    return ok(id, {
      capabilities: { tools: { listChanged: false } },
      instructions: INSTRUCTIONS,
      protocolVersion: negotiateProtocolVersion(params?.protocolVersion),
      serverInfo: SERVER_INFO,
    });
  }
  if (method.startsWith("notifications/")) {
    return null;
  }
  if (method === "ping") {
    return ok(id, {});
  }
  if (method === "tools/list") {
    return ok(id, { tools: TOOLS });
  }
  if (method === "tools/call") {
    return handleToolsCall(id, params, catalog);
  }
  return err(id, -32_601, `Method not found: ${method}`);
}

function isInvalidRequest(reply: Json): boolean {
  return (reply.error as { code?: number } | undefined)?.code === -32_600;
}

function json(
  body: unknown,
  status = 200,
  extra: Record<string, string> = {}
): Response {
  return Response.json(body, {
    headers: { ...CORS, ...extra },
    status,
  });
}

/**
 * Split on `separator` where it is outside `<…>` and outside quotes. Inside a
 * quoted-string a backslash escapes the next character (RFC 9110 quoted-pair),
 * so `\"` does not close the quote.
 */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let inUri = false,
    quoted = false,
    start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted && char === "\\") {
      index += 1;
    } else if (char === '"' && !inUri) {
      quoted = !quoted;
    } else if (!quoted && char === "<") {
      inUri = true;
    } else if (!quoted && char === ">") {
      inUri = false;
    } else if (!(quoted || inUri) && char === separator) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * Every relation type named by a `rel` parameter in a Link header (RFC 8288),
 * lowercased: quoted or bare, one or several per link. Text inside a target
 * URI never counts.
 */
export function linkRelations(header: string): Set<string> {
  const relations = new Set<string>();
  for (const link of splitOutside(header, ",")) {
    for (const param of splitOutside(link.slice(link.indexOf(">") + 1), ";")) {
      const [key = "", ...rest] = param.split("=");
      if (key.trim().toLowerCase() === "rel") {
        for (const token of rest
          .join("=")
          .replaceAll('"', "")
          .trim()
          .split(/\s+/u)) {
          relations.add(token.toLowerCase());
        }
      }
    }
  }
  return relations;
}

/**
 * Discovery relations on HTML documents, so an agent that fetched any page
 * can find the API catalog, the server card and the sitemap. A relation the
 * response already carries (from `_headers`, say) is not repeated.
 */
export function withAgentLinks(response: Response): Response {
  const contentType = response.headers.get("content-type") ?? "",
    headers = new Headers(response.headers);
  if (!contentType.includes("text/html")) {
    return response;
  }
  // oxlint-disable-next-line eslint/one-var -- read only for HTML responses
  const existing = headers.get("link") ?? "";
  // oxlint-disable-next-line eslint/one-var -- parsed from existing, read just above
  const relations = linkRelations(existing);
  for (const { rel, value } of DISCOVERY_LINKS) {
    if (!relations.has(rel)) {
      headers.append("Link", value);
    }
  }
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

async function limited(
  request: Request,
  env: McpEnv
): Promise<Response | null> {
  const key = request.headers.get("cf-connecting-ip") ?? "anon",
    limiter = env.MCP_RATE_LIMITER;
  if (!limiter) {
    return null;
  }
  // oxlint-disable-next-line eslint/one-var -- success depends on the await below the guard
  const { success } = await limiter.limit({ key });
  if (success) {
    return null;
  }
  return json(
    err(null, -32_029, "Rate limit exceeded — slow down and retry shortly."),
    429,
    { "retry-after": "10" }
  );
}

export async function handleMcp(
  request: Request,
  env: McpEnv
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: CORS, status: 204 });
  }
  if (request.method === "GET") {
    return new Response(
      "American Legal Digest MCP server. POST JSON-RPC (MCP Streamable HTTP) to this endpoint.",
      { headers: { Allow: "POST, OPTIONS", ...CORS }, status: 405 }
    );
  }
  if (request.method !== "POST") {
    return new Response("Method not allowed", {
      headers: { Allow: "POST, OPTIONS", ...CORS },
      status: 405,
    });
  }

  const blocked = await limited(request, env);
  if (blocked) {
    return blocked;
  }

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return json(err(null, -32_700, "Parse error"), 400);
  }

  if (
    Array.isArray(message) &&
    (message.length === 0 || message.length > MAX_BATCH)
  ) {
    return json(
      err(null, -32_600, `A batch holds 1 to ${MAX_BATCH} messages.`),
      400
    );
  }
  // oxlint-disable-next-line eslint/one-var -- catalog loads only after the batch check
  const catalog = await loadCatalog(request, env);
  if (Array.isArray(message)) {
    const replies = message
      .map((item) => handleMessage(item, catalog))
      .filter((reply): reply is Json => reply !== null);
    return replies.length
      ? json(replies)
      : new Response(null, { headers: CORS, status: 202 });
  }
  // oxlint-disable-next-line eslint/one-var -- reply is only needed on the single-message path
  const reply = handleMessage(message, catalog);
  if (reply === null) {
    return new Response(null, { headers: CORS, status: 202 });
  }
  return json(reply, isInvalidRequest(reply) ? 400 : 200);
}
