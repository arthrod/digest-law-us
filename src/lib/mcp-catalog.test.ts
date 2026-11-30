import { describe, expect, test } from "bun:test";

import {
  currentLabels,
  findConcept,
  listConcepts,
  searchConcepts,
  searchConceptsPage,
  toCatalog,
  withBuiltPages,
  withCurrentLabels,
} from "./mcp-catalog";
import type { CatalogSource } from "./mcp-catalog";

const GONE = "cccccccccccccccccccccccccccccccc",
  LIVE = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  MERGED = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  ROOT = "dddddddddddddddddddddddddddddddd",
  // oxlint-disable-next-line eslint/sort-vars -- RECORDS closes over the ids above
  RECORDS: CatalogSource[] = [
    {
      id: ROOT,
      keys: [""],
      label: "",
      retired: "2026-10-02",
    },
    {
      id: LIVE,
      keys: ["evidence-law/old-name", "evidence-law/proof-of-writings"],
      label: "Proof of writings",
    },
    {
      id: MERGED,
      keys: ["evidence-law/duplicate"],
      label: "Duplicate",
      replacedBy: LIVE,
      retired: "2026-10-02",
    },
    {
      id: GONE,
      keys: ["evidence-law/withdrawn-topic"],
      label: "Withdrawn",
      retired: "2026-10-02",
    },
  ],
  catalog = toCatalog(RECORDS);

describe("toCatalog", () => {
  test("drops an empty route and keeps the current key", () => {
    expect(catalog.concepts.map((concept) => concept.id)).toEqual([
      LIVE,
      MERGED,
      GONE,
    ]);
    expect(catalog.concepts[0]?.route).toBe("evidence-law/proof-of-writings");
  });

  test("a merged concept points at the survivor's current route", () => {
    const merged = catalog.concepts.find((concept) => concept.id === MERGED);
    expect(merged?.retired).toBe(true);
    expect(merged?.successor).toBe("evidence-law/proof-of-writings");
  });

  test("a cycle does not invent a successor", () => {
    const cycled = toCatalog([
      {
        id: "aa",
        keys: ["a"],
        label: "A",
        replacedBy: "bb",
        retired: "2026-01-01",
      },
      {
        id: "bb",
        keys: ["b"],
        label: "B",
        replacedBy: "aa",
        retired: "2026-01-01",
      },
    ]);
    expect(cycled.concepts.every((concept) => !concept.successor)).toBe(true);
  });
});

describe("search and list", () => {
  test("search matches the label and skips tombstones by default", () => {
    const hits = searchConcepts(catalog, "proof", 20, false);
    expect(hits.map((concept) => concept.id)).toEqual([LIVE]);
  });

  test("an empty query matches nothing", () => {
    expect(searchConcepts(catalog, "  ", 20, false)).toEqual([]);
  });

  test("list filters by area and paginates", () => {
    const page = listConcepts(catalog, {
      area: "evidence-law",
      includeRetired: false,
      limit: 1,
      page: 1,
    });
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe(LIVE);
  });

  test("includeRetired brings tombstones back", () => {
    const page = listConcepts(catalog, {
      area: "",
      includeRetired: true,
      limit: 20,
      page: 1,
    });
    expect(page.total).toBe(3);
  });

  test("find prefers the id over the route", () => {
    expect(findConcept(catalog, { id: GONE, route: "" })?.label).toBe(
      "Withdrawn"
    );
    expect(
      findConcept(catalog, {
        id: "",
        route: "evidence-law/proof-of-writings",
      })?.id
    ).toBe(LIVE);
  });
});

describe("withBuiltPages", () => {
  test("drops a live concept whose page was not built", () => {
    const { catalog: built, dropped } = withBuiltPages(catalog, () => false);
    expect(dropped).toEqual(["evidence-law/proof-of-writings"]);
    expect(built.concepts.some((concept) => concept.id === LIVE)).toBe(false);
  });

  test("keeps tombstones: the identity resolver still answers for them", () => {
    const { catalog: built } = withBuiltPages(catalog, () => false);
    expect(built.concepts.map((concept) => concept.id)).toEqual([MERGED, GONE]);
  });

  test("a successor without a page is not offered as a link", () => {
    const { catalog: built } = withBuiltPages(catalog, () => false),
      merged = built.concepts.find((concept) => concept.id === MERGED);
    expect(merged?.successor).toBeUndefined();
  });

  test("a built page keeps the concept and its successor link", () => {
    const { catalog: built, dropped } = withBuiltPages(
        catalog,
        (route) => route === "evidence-law/proof-of-writings"
      ),
      merged = built.concepts.find((concept) => concept.id === MERGED);
    expect(dropped).toEqual([]);
    expect(built.concepts).toHaveLength(3);
    expect(merged?.successor).toBe("evidence-law/proof-of-writings");
  });
});

describe("current labels", () => {
  const A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    IRI = "https://w3id.org/digest-law/concept/",
    skos = {
      "@graph": [
        {
          "@id": "https://w3id.org/digest-law/us/",
          "@type": "skos:ConceptScheme",
        },
        {
          "@id": `${IRI}${A}`,
          "skos:prefLabel": {
            "@language": "en",
            "@value": "Manure as Appurtenant to Land",
          },
        },
        { "@id": `${IRI}${B}`, "skos:prefLabel": "Interbank Collection" },
        {
          "@id": `${IRI}dddddddddddddddddddddddddddddddd`,
          "skos:prefLabel": [{ "@language": "en", "@value": "First" }],
        },
        { "@id": `${IRI}eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee` },
      ],
    };

  test("reads each concept's prefLabel, in every JSON-LD shape", () => {
    expect([...currentLabels(skos)].toSorted()).toEqual([
      [A, "Manure as Appurtenant to Land"],
      [B, "Interbank Collection"],
      ["dddddddddddddddddddddddddddddddd", "First"],
    ]);
  });

  test.each([null, 42, "x", {}, { "@graph": "nope" }])(
    "a dump without a graph yields no labels (%p)",
    (value) => {
      expect(currentLabels(value).size).toBe(0);
    }
  );

  test("replaces mint-time labels and counts the changes", () => {
    const { catalog: labelled, refreshed } = withCurrentLabels(
      {
        concepts: [
          {
            id: A,
            label: "MANURE AS APPURTENANT TO LAND",
            retired: false,
            route: "a",
          },
          { id: B, label: "Interbank Collection", retired: false, route: "b" },
          { id: GONE, label: "Withdrawn", retired: true, route: "c" },
        ],
        version: 1,
      },
      currentLabels(skos)
    );
    expect(labelled.concepts.map((concept) => concept.label)).toEqual([
      "Manure as Appurtenant to Land",
      "Interbank Collection",
      "Withdrawn",
    ]);
    expect(refreshed).toBe(1);
  });
});

describe("ranked multi-word search, pagination, facets, and SKOS synonyms (#424)", () => {
  const JURY_FIXTURE = {
    concepts: [
      {
        id: "11111111111111111111111111111111",
        kind: "digest" as const,
        label: "Damages for Injury to Goods",
        retired: false,
        route: "agriculture-law/damages-for-injury-to-goods",
      },
      {
        id: "22222222222222222222222222222222",
        kind: "digest" as const,
        label: "Wilful and Malicious Injury to Property",
        retired: false,
        route: "bankruptcy-law/wilful-and-malicious-injury-to-property",
      },
      {
        altLabels: ["Contractual Jury Waiver"],
        definition: "Enforceability of pre-dispute contractual jury waivers.",
        id: "33333333333333333333333333333333",
        kind: "digest" as const,
        label: "Waiver of Jury Trial",
        retired: false,
        route: "procedural-law/trial/waiver-of-jury-trial",
      },
      {
        id: "44444444444444444444444444444444",
        kind: "container" as const,
        label: "Bank Officer Fraud in Commercial Loan Applications",
        retired: false,
        route: "banking-law/loans/bank-officer-fraud",
      },
      {
        id: "55555555555555555555555555555555",
        kind: "digest" as const,
        label: "Fraud",
        retired: false,
        route: "law-of-wrongdoing/fraud",
      },
    ],
    version: 1 as const,
  };

  test("matches multi-word queries in any order and does not match 'jury' inside 'injury'", () => {
    expect(
      searchConcepts(JURY_FIXTURE, "jury trial waiver", 10, false).map(
        (c) => c.label
      )
    ).toEqual(["Waiver of Jury Trial"]);
    expect(
      searchConcepts(JURY_FIXTURE, "waiver jury", 10, false).map((c) => c.label)
    ).toEqual(["Waiver of Jury Trial"]);
    expect(
      searchConcepts(JURY_FIXTURE, "jury", 10, false).map((c) => c.label)
    ).toEqual(["Waiver of Jury Trial"]);
  });

  test("ranks exact doctrinal headings ahead of alphabetically earlier narrow sub-topics", () => {
    const hits = searchConcepts(JURY_FIXTURE, "fraud", 10, false);
    expect(hits.map((c) => c.route)).toEqual([
      "law-of-wrongdoing/fraud",
      "banking-law/loans/bank-officer-fraud",
    ]);
  });

  test("matches SKOS altLabels, supports substring opt-in, and paginates with area facets", () => {
    expect(
      searchConceptsPage(JURY_FIXTURE, {
        limit: 10,
        query: "contractual waiver",
      }).items[0]?.label
    ).toBe("Waiver of Jury Trial");

    // Substring opt-in finds 'jury' inside 'injury' when explicitly asked.
    expect(
      searchConceptsPage(JURY_FIXTURE, {
        limit: 10,
        query: "jury",
        substring: true,
      }).total
    ).toBe(3);

    // Pagination + area facets on fraud.
    const page1 = searchConceptsPage(JURY_FIXTURE, {
        limit: 1,
        page: 1,
        query: "fraud",
      }),
      page2 = searchConceptsPage(JURY_FIXTURE, {
        limit: 1,
        page: 2,
        query: "fraud",
      });
    expect(page1.total).toBe(2);
    expect(page1.items[0]?.route).toBe("law-of-wrongdoing/fraud");
    expect(page2.items[0]?.route).toBe("banking-law/loans/bank-officer-fraud");
    expect(page1.facets.areas).toEqual([
      { area: "banking-law", count: 1 },
      { area: "law-of-wrongdoing", count: 1 },
    ]);
  });

  test("ranks exact OR branch hits ahead of sub-topics, indexes definitions, resolves dashed UUID URLs, and filters pinned", () => {
    // Exact branch hit ("Fraud") ranks above sub-topic even in an OR query.
    const orHits = searchConceptsPage(JURY_FIXTURE, {
        limit: 10,
        query: "fraud OR duress",
      }),
      wrongArea = searchConceptsPage(JURY_FIXTURE, {
        area: "evidence-law",
        limit: 10,
        query: "55555555555555555555555555555555",
      });
    expect(orHits.items[0]?.label).toBe("Fraud");

    // Definition tokens are searchable.
    expect(
      searchConceptsPage(JURY_FIXTURE, {
        limit: 10,
        query: "pre-dispute enforceability",
      }).items.map((c) => c.label)
    ).toEqual(["Waiver of Jury Trial"]);

    // Dashed UUID in /id/ and /concept/ URLs resolves cleanly.
    expect(
      findConcept(JURY_FIXTURE, {
        id: "https://w3id.org/digest-law/concept/55555555-5555-5555-5555-555555555555",
        route: "",
      })?.label
    ).toBe("Fraud");

    // Pinned concept is omitted when excluded by area or kind filter.
    expect(wrongArea.total).toBe(0);
    expect(wrongArea.pinned).toBeUndefined();
  });
});
