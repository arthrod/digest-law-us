import { describe, expect, test } from "bun:test";

import { detectConceptLookup, withHighlightParam } from "./search-client";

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

  test("leaves external URLs and chrome pages untouched", () => {
    expect(
      withHighlightParam("https://www.law.cornell.edu/rules/fre", "hearsay")
    ).toBe("https://www.law.cornell.edu/rules/fre");
    expect(withHighlightParam("/methodology/", "evidence")).toBe(
      "/methodology/"
    );
    expect(withHighlightParam("/", "evidence")).toBe("/");
  });
});
