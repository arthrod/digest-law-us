import { describe, expect, test } from "bun:test";

import { handleMcp, resetMcpCatalogCache } from "../../worker/mcp";
import type { Catalog } from "./mcp-catalog";
import {
  areaLabelFromRoute,
  detectConceptLookup,
  normalizeMcpConcept,
  normalizeMcpSearchPayload,
  withHighlightParam,
} from "./search-client";

describe("detectConceptLookup", () => {
  test("recognizes 32-hex IDs, UUIDs, w3id IRIs, /id/ paths, and taxonomy URNs", () => {
    expect(detectConceptLookup("a1b2c3d4e5f64789a1b2c3d4e5f64789")).toBe(
      "a1b2c3d4e5f64789a1b2c3d4e5f64789"
    );
    expect(detectConceptLookup("a1b2c3d4-e5f6-4789-a1b2-c3d4e5f64789")).toBe(
      "a1b2c3d4-e5f6-4789-a1b2-c3d4e5f64789"
    );
    expect(
      detectConceptLookup(
        "  https://w3id.org/digest-law/concept/a1b2c3d4e5f64789a1b2c3d4e5f64789  "
      )
    ).toBe(
      "https://w3id.org/digest-law/concept/a1b2c3d4e5f64789a1b2c3d4e5f64789"
    );
    expect(
      detectConceptLookup("urn:legal-taxonomy:issue:evidence:proof_of_writings")
    ).toBe("urn:legal-taxonomy:issue:evidence:proof_of_writings");
    expect(detectConceptLookup("/id/a1b2c3d4e5f64789a1b2c3d4e5f64789")).toBe(
      "/id/a1b2c3d4e5f64789a1b2c3d4e5f64789"
    );
  });

  test("returns null for ordinary keyword and phrase queries", () => {
    expect(detectConceptLookup("promissory estoppel")).toBeNull();
    expect(detectConceptLookup("hearsay")).toBeNull();
    expect(detectConceptLookup("")).toBeNull();
  });
});

describe("withHighlightParam", () => {
  test("decorates internal digest, audit, and source paths while preserving hashes", () => {
    expect(
      withHighlightParam(
        "/evidence-law/proof-of-writings/#overview",
        "best evidence"
      )
    ).toBe("/evidence-law/proof-of-writings/?highlight=best+evidence#overview");
    expect(
      withHighlightParam(
        "https://digest.law/evidence-law/proof-of-writings/sources/fre-1002/",
        "original"
      )
    ).toBe(
      "https://digest.law/evidence-law/proof-of-writings/sources/fre-1002/?highlight=original"
    );
  });

  test("does not skip corpus routes that merely share a prefix with chrome routes", () => {
    expect(withHighlightParam("/search-and-seizure/", "warrant")).toBe(
      "/search-and-seizure/?highlight=warrant"
    );
    expect(withHighlightParam("/about-face-doctrine/", "estoppel")).toBe(
      "/about-face-doctrine/?highlight=estoppel"
    );
  });

  test("leaves external URLs and chrome pages untouched", () => {
    expect(
      withHighlightParam("https://www.law.cornell.edu/rules/fre", "hearsay")
    ).toBe("https://www.law.cornell.edu/rules/fre");
    expect(withHighlightParam("/methodology/", "evidence")).toBe(
      "/methodology/"
    );
    expect(withHighlightParam("/search/", "evidence")).toBe("/search/");
    expect(withHighlightParam("/", "evidence")).toBe("/");
  });
});

describe("MCP wire contract parity (worker/mcp.ts → search-client.ts)", () => {
  test("normalizes live handleMcp search_concepts and get_concept payloads without dropping items or mis-flagging retired", async () => {
    resetMcpCatalogCache();
    const catalog: Catalog = {
        concepts: [
          {
            altLabels: ["Best Evidence Rule"],
            definition: "Requires the original writing to prove its content.",
            id: "691cb57e28934dd3a48cf49fb2bd84bd",
            kind: "digest",
            label: "Original Document Requirement",
            retired: false,
            route:
              "evidence-law/best-evidence-rule/original-document-requirement",
          },
        ],
        version: 1,
      },
      env = {
        ASSETS: {
          fetch: () => Promise.resolve(Response.json(catalog)),
        },
      },
      rpc = async (name: string, args: Record<string, unknown>) => {
        const res = await handleMcp(
            new Request("https://digest.law/mcp", {
              body: JSON.stringify({
                id: 1,
                jsonrpc: "2.0",
                method: "tools/call",
                params: { arguments: args, name },
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }),
            env
          ),
          // oxlint-disable-next-line eslint/sort-vars -- body awaits res.json()
          body = (await res.json()) as {
            result: { structuredContent: unknown };
          };
        return body.result.structuredContent;
      },
      // oxlint-disable-next-line eslint/sort-vars -- searchOut and getOut call rpc
      searchOut = normalizeMcpSearchPayload(
        await rpc("search_concepts", { query: "best evidence" })
      ),
      // oxlint-disable-next-line eslint/sort-vars -- getOut calls rpc
      getOut = normalizeMcpConcept(
        await rpc("get_concept", { id: "691cb57e28934dd3a48cf49fb2bd84bd" })
      );

    expect(searchOut.total).toBe(1);
    expect(searchOut.hits).toHaveLength(1);
    expect(searchOut.hits[0]).toMatchObject({
      alt_labels: ["Best Evidence Rule"],
      id: "691cb57e28934dd3a48cf49fb2bd84bd",
      kind: "digest",
      label: "Original Document Requirement",
      retired: false,
    });
    expect(areaLabelFromRoute(searchOut.hits[0]?.route ?? "")).toBe(
      "Evidence Law"
    );
    expect(getOut?.retired).toBe(false);
    expect(getOut?.alt_labels).toEqual(["Best Evidence Rule"]);
  });
});
