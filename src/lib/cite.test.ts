import { describe, expect, test } from "bun:test";

import { buildDigestCitation } from "./cite";
import { allConcepts } from "./concept-ids";

describe("buildDigestCitation", () => {
  test("resolves registered concept to permanent w3id.org/digest-law/concept/{id} IRI", () => {
    const live = allConcepts().find(
        (c) => !c.retired && c.keys.some((k) => k.includes("/"))
      ),
      // oxlint-disable-next-line eslint/sort-vars -- route reads live (TDZ)
      route = live?.keys.at(-1) ?? "evidence-law/proof-of-writings",
      // oxlint-disable-next-line eslint/sort-vars -- cite reads route (TDZ)
      cite = buildDigestCitation({
        areaLabel: "Evidence Law",
        created: "2026-08-01",
        label: "Proof of Writings",
        modified: "2026-11-04T12:00:00Z",
        slugPath: route,
      });

    if (live) {
      expect(cite.registered).toBe(true);
      expect(cite.iri).toBe(`https://w3id.org/digest-law/concept/${live.id}`);
      expect(cite.shortUrl).toBe(`https://digest.law/id/${live.id}`);
    }
    expect(cite.legalCitation).toContain(
      "Proof of Writings, in American Legal Digest: Evidence Law"
    );
    expect(cite.legalCitation).toContain("(CC BY 4.0).");
    expect(cite.markdown).toBe(
      `[Proof of Writings — American Legal Digest](${cite.iri})`
    );
    expect(cite.label).toBe("Proof of Writings");
    expect(cite.filenameBase).toMatch(/^digest-law-[a-z0-9-]+$/u);
    expect(cite.bibtex).toContain("author = {{American Legal Digest}}");
    expect(cite.bibtex).toContain("year = {2026}");
    expect(cite.ris).toContain("TY  - ELEC\n");
    expect(cite.ris).toContain("TI  - Proof of Writings\n");
    expect(cite.ris).toContain(`UR  - ${cite.iri}\n`);
    expect(cite.ris.endsWith("ER  - ")).toBe(true);
    expect(cite.metaTags).toContainEqual({
      content: "2026/11/04",
      name: "citation_publication_date",
    });
    expect(cite.metaTags).toContainEqual({
      content: cite.iri,
      name: "DC.identifier",
    });
    expect(cite.metaTags).toContainEqual({
      content: "American Legal Digest",
      name: "citation_publisher",
    });
    expect(cite.metaTags).toContainEqual({
      content: "en",
      name: "citation_language",
    });
  });

  test("escapes BibTeX special characters, sanitizes RIS newlines, and falls back cleanly", () => {
    const cite = buildDigestCitation({
      areaLabel: "Mergers &\nAcquisitions",
      label: "Section 10(b) & Rule 10b-5_Liability",
      slugPath: "unregistered-test-area/rule-10b-5",
    });
    expect(cite.registered).toBe(false);
    expect(cite.iri).toBe(
      "https://w3id.org/digest-law/us/unregistered-test-area/rule-10b-5/"
    );
    expect(cite.bibtex).toContain(
      String.raw`Section 10(b) \& Rule 10b-5\_Liability`
    );
    expect(cite.ris).toContain("KW  - Mergers & Acquisitions\n");
  });
});
