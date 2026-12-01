/**
 * The concept-identity resolver: what `w3id.org/digest-law/concept/{id}`
 * lands on (P1-001, P1-002, P1-014G).
 */
import { beforeEach, describe, expect, test } from "bun:test";

import worker, {
  handleConceptId,
  prefersJsonLd,
  resetIdMapCache,
} from "./index";
import { resetMcpCatalogCache } from "./mcp";

const GONE = "00000000000000000000000000000009",
  LIVE = "9460d81470154e458335365e3b4c5014",
  MERGED = "0000000000000000000000000000000a",
  // oxlint-disable-next-line eslint/sort-vars -- MAP and CATALOG use LIVE/MERGED/GONE (TDZ)
  CATALOG = {
    concepts: [
      {
        altLabels: ["Best Evidence"],
        definition: "Rules governing proof of the contents of writings.",
        id: LIVE,
        kind: "digest",
        label: "Proof of Writings",
        retired: false,
        route: "evidence-law/proof-of-writings",
      },
    ],
    generatedAt: "2026-11-30T00:00:00Z",
    version: 1,
  },
  // oxlint-disable-next-line eslint/sort-vars -- MAP uses MERGED as a key; sorting would hit the TDZ
  MAP = {
    replaced: { [MERGED]: "evidence-law/proof-of-writings" },
    retired: { [GONE]: "evidence-law/withdrawn-topic" },
    routes: { [LIVE]: "evidence-law/proof-of-writings" },
    version: 1,
  },
  get = (id: string, method = "GET", headers?: Record<string, string>) =>
    new Request(`https://digest.law/id/${id}`, { headers, method });

function envWith(map: unknown, ok = true, catalog?: unknown) {
  return {
    ASSETS: {
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/mcp-catalog.json") {
          return Promise.resolve(
            catalog
              ? Response.json(catalog)
              : new Response("missing", { status: 404 })
          );
        }
        return Promise.resolve(
          ok ? Response.json(map) : new Response("nope", { status: 500 })
        );
      },
    },
  } as unknown as Parameters<typeof handleConceptId>[1];
}

/** ASSETS whose fetch rejects outright, rather than answering non-ok. */
function throwingEnv() {
  return {
    ASSETS: { fetch: () => Promise.reject(new Error("network")) },
  } as unknown as Parameters<typeof handleConceptId>[1];
}

/** ASSETS that answers 200 with a body that is not JSON. */
function brokenJsonEnv() {
  return {
    ASSETS: {
      fetch: () =>
        Promise.resolve(new Response("{ truncated", { status: 200 })),
    },
  } as unknown as Parameters<typeof handleConceptId>[1];
}

/** ASSETS answers the id map for /id-map.json and a page for anything else. */
function routedEnv() {
  return {
    ASSETS: {
      fetch: (request: Request) =>
        Promise.resolve(
          new URL(request.url).pathname === "/id-map.json"
            ? Response.json(MAP)
            : new Response("<html>page</html>", { status: 200 })
        ),
    },
  } as unknown as Parameters<typeof worker.fetch>[1];
}

beforeEach(() => {
  resetIdMapCache();
  resetMcpCatalogCache();
});

describe("resolving a concept id", () => {
  test("a live concept redirects to its current route with Vary: Accept", async () => {
    const response = await handleConceptId(get(LIVE), envWith(MAP), LIVE);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(
      "https://digest.law/evidence-law/proof-of-writings/"
    );
    expect(response.headers.get("vary")).toBe("Accept");
  });

  test("Accept: application/ld+json returns 200 SKOS JSON-LD for a live concept", async () => {
    const response = await handleConceptId(
      get(LIVE, "GET", { accept: "application/ld+json" }),
      envWith(MAP, true, CATALOG),
      LIVE
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/ld+json; charset=utf-8"
    );
    expect(response.headers.get("vary")).toBe("Accept");
    expect(await response.json()).toEqual({
      "@context": {
        schema: "https://schema.org/",
        skos: "http://www.w3.org/2004/02/skos/core#",
      },
      "@id": `https://w3id.org/digest-law/concept/${LIVE}`,
      "@type": "skos:Concept",
      "schema:url": "https://digest.law/evidence-law/proof-of-writings/",
      "skos:altLabel": [{ "@language": "en", "@value": "Best Evidence" }],
      "skos:definition": {
        "@language": "en",
        "@value": "Rules governing proof of the contents of writings.",
      },
      "skos:inScheme": { "@id": "https://w3id.org/digest-law/us/" },
      "skos:prefLabel": { "@language": "en", "@value": "Proof of Writings" },
    });
  });

  test("HEAD with Accept: application/ld+json returns 200 with empty body", async () => {
    const response = await handleConceptId(
      get(LIVE, "HEAD", { accept: "application/ld+json" }),
      envWith(MAP, true, CATALOG),
      LIVE
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  test("prefersJsonLd respects q-values and falls back to 301 when HTML wins or catalog is absent", async () => {
    expect(prefersJsonLd("application/ld+json")).toBe(true);
    expect(prefersJsonLd("text/html;q=0.5, application/ld+json;q=0.9")).toBe(
      true
    );
    expect(prefersJsonLd("text/html, application/ld+json;q=0.5")).toBe(false);
    expect(prefersJsonLd("application/ld+json;q=0")).toBe(false);
    expect(prefersJsonLd("*/*")).toBe(false);

    const htmlPreferred = await handleConceptId(
        get(LIVE, "GET", { accept: "text/html, application/ld+json;q=0.5" }),
        envWith(MAP, true, CATALOG),
        LIVE
      ),
      missingCatalog = await handleConceptId(
        get(LIVE, "GET", { accept: "application/ld+json" }),
        envWith(MAP),
        LIVE
      );
    expect(htmlPreferred.status).toBe(301);
    expect(missingCatalog.status).toBe(301);
  });

  test("a retired concept is 410 Gone, not 404", async () => {
    // 404 would say the identifier never existed. It did, and it is never
    // reused — the tombstone is the honest answer.
    const response = await handleConceptId(get(GONE), envWith(MAP), GONE);
    expect(response.status).toBe(410);
    expect(response.headers.get("vary")).toBe("Accept");
    expect(await response.text()).toContain("evidence-law/withdrawn-topic");
  });

  test("a merged-away duplicate redirects to the concept that absorbed it", async () => {
    const response = await handleConceptId(get(MERGED), envWith(MAP), MERGED);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(
      "https://digest.law/evidence-law/proof-of-writings/"
    );
    expect(response.headers.get("vary")).toBe("Accept");
  });

  test("a map built before merges existed still resolves", async () => {
    const { replaced: _replaced, ...old } = MAP,
      live = await handleConceptId(get(LIVE), envWith(old), LIVE);
    expect(live.status).toBe(301);
    resetIdMapCache();
    expect(
      // oxlint-disable-next-line unicorn/no-await-expression-member -- must run after resetIdMapCache(); a named const would need a one-var disable instead
      (await handleConceptId(get(MERGED), envWith(old), MERGED)).status
    ).toBe(404);
  });

  test("an unknown but well-formed id is 404", async () => {
    const missing = "f".repeat(32),
      response = await handleConceptId(get(missing), envWith(MAP), missing);
    expect(response.status).toBe(404);
  });

  test("a malformed id is 404 and says what an id looks like", async () => {
    const response = await handleConceptId(
      get("not-an-id"),
      envWith(MAP),
      "not-an-id"
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("32 lowercase hex");
  });

  test("HEAD is allowed; POST is not", async () => {
    const head = await handleConceptId(get(LIVE, "HEAD"), envWith(MAP), LIVE),
      post = await handleConceptId(get(LIVE, "POST"), envWith(MAP), LIVE);
    expect(head.status).toBe(301);
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
  });

  test("an unavailable id map is 503, not a wrong redirect", async () => {
    const response = await handleConceptId(
      get(LIVE),
      envWith(MAP, false),
      LIVE
    );
    expect(response.status).toBe(503);
  });

  test("a failed load is not cached, so the next request retries", async () => {
    await handleConceptId(get(LIVE), envWith(MAP, false), LIVE);
    const retry = await handleConceptId(get(LIVE), envWith(MAP), LIVE);
    expect(retry.status).toBe(301);
  });

  test("a load that throws is 503, and is not cached either", async () => {
    // A non-ok response is only one way to fail: the fetch itself can reject.
    // Caching the rejected promise would 500 every later /id/ request for the
    // life of the isolate — one blip, permanent outage, no recovery.
    const first = await handleConceptId(get(LIVE), throwingEnv(), LIVE),
      retry = await handleConceptId(get(LIVE), envWith(MAP), LIVE);
    expect(first.status).toBe(503);
    expect(retry.status).toBe(301);
  });

  test("a truncated id map is 503, not an unhandled parse error", async () => {
    // A 200 that is not JSON: the asset was cut off or half-deployed.
    const response = await handleConceptId(get(LIVE), brokenJsonEnv(), LIVE);
    expect(response.status).toBe(503);
  });
});

describe("routing", () => {
  test("/id/{id} reaches the resolver, with or without a trailing slash", async () => {
    for (const url of [
      `https://digest.law/id/${LIVE}`,
      `https://digest.law/id/${LIVE}/`,
    ]) {
      const response = await worker.fetch(new Request(url), routedEnv());
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe(
        "https://digest.law/evidence-law/proof-of-writings/"
      );
    }
  });

  test("an uppercase id resolves — hex case is not identity", async () => {
    const response = await worker.fetch(
      new Request(`https://digest.law/id/${LIVE.toUpperCase()}`),
      routedEnv()
    );
    expect(response.status).toBe(301);
  });

  test("everything else still falls through to the assets", async () => {
    const response = await worker.fetch(
      new Request("https://digest.law/evidence-law/"),
      routedEnv()
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("page");
  });
});
