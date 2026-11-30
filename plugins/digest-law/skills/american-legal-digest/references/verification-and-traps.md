# US Legal Research Verification & Common Traps

Use this checklist before delivering a memo, brief section, or doctrinal answer
sourced from `digest.law`.

## 1. Never Confuse Digest Synthesis with Verbatim Primary Text

- **Trap**: Quoting a crisp sentence from `/{route}/` and attributing those
  exact words to a Supreme Court opinion or statute cited at the end of the
  paragraph.
- **Rule**: Treat the digest body as secondary doctrinal synthesis (like a
  treatise or Restatement reporter's note). Before placing quotation marks
  around statutory text or judicial language, fetch `/{route}/sources/{slug}/`
  (with `Accept: text/markdown`) and confirm the exact words appear as **one
  single continuous span** in the retained primary source.

## 2. Distinguish Federal, State, Uniform, and Restatement Rules

- **Trap**: Stating "under US contract law…" or "under US evidence law…" as a
  single national rule when jurisdictions split.
- **Rule**: Check the digest's _Governing Framework_ and _Competing Views /
  Jurisdictional Splits_ sections:
  - **Federal vs. State**: Federal Rules of Evidence / Civil Procedure govern
    federal courts; state courts apply state codes or common law even when
    modeled on federal rules.
  - **Circuit Splits**: Note which U.S. Courts of Appeals adopt each side when
    Supreme Court precedent leaves an issue open.
  - **Common Law vs. UCC**: Goods contracts (UCC Article 2) diverge sharply
    from services/real-estate common law (Restatement (Second) of Contracts) on
    modification, firm offers, battle of the forms, and statute of frauds.
  - **Restatements**: Restatements are persuasive secondary authority unless
    expressly adopted by a jurisdiction's courts.

## 3. Respect Documented Absence

- **Trap**: Seeing an Absence Panel on `/{route}/statutory/` (for a purely
  common-law doctrine) or `/{route}/caselaw/` and filling the gap with
  unverified citations from model weights.
- **Rule**: Documented absence is an affirmative research finding — the probe
  queried public channels and found no retainable authority of that class.
  Report that the doctrine is primarily judicial (or statutory) and cite only
  authorities you have verified in `sources/` or another primary repository.

## 4. Check Multi-Part Sources Completely

- Long opinions, agency rules, and statutory titles split across
  `/{route}/sources/{slug}/`, `…/2/`, `…/3/` (~200 KB per chunk). Check whether
  the header notes `Part 1 of N` before concluding a section or dissent is
  omitted.

## 5. Always Disclose Currency and Scope

- Report the digest's `modified` date (visible in the page's YAML frontmatter
  when fetched with `Accept: text/markdown` and in `article:modified_time`).
- Remind readers relying on an answer for a live matter to Shepardize / check
  subsequent enactments after the digest's revision date.

## 6. Watch for Historical & West 1914 Taxonomy Headings

- Because roughly 85% of the open-access public-domain source base dates from
  1830–1930, some taxonomy nodes retain classical or West 1914 doctrinal
  headings (e.g., _Trover and Conversion_, _Assumpsit_, _Quasi-Contracts_).
- Check `alt_labels` and `historical_labels` when a modern practitioner term
  misses, and never treat a nineteenth-century procedural label as current
  statutory terminology without verifying modern codification.

## 7. Handle Merged (`301`) and Retired (`410`) Concept IRIs Properly

- When `get_concept` returns `retired: true` with `successor` /
  `successor_url`, follow the surviving concept (the topic was deduplicated,
  not deleted).
- When `retired: true` has no `successor` (or `/id/{id}` returns `410 Gone`),
  the bundle was withdrawn below the two-source evidence floor — never invent
  a replacement URL.

## 8. Cross-Check Modern Statutory & Regulatory Currency on Primary Portals

When a matter requires up-to-the-minute federal or state enactments beyond the
digest's retained sources, verify against official open US portals:

- **Federal & state case law**: [CourtListener](https://www.courtlistener.com/)
- **Federal statutes & Congressional publications**: [GovInfo](https://www.govinfo.gov/) and [U.S. Code (OLRC)](https://uscode.house.gov/)
- **Federal regulations**: [eCFR](https://www.ecfr.gov/)
- **Annotated rules & codes**: [Cornell LII](https://www.law.cornell.edu/)
