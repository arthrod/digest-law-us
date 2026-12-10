# Composite-root dissolution (round 5, 2026-12-08)

The 10 "composite root" umbrella areas (60 cross-cutting topics) were dissolved and every
topic reassigned to the appropriate doctrinal subject area. Placement was adjudicated by a
swarm of 22 `topic-dedupe-swarm` executions (deployment `digest-topic-swarm`, 3 models,
max 3 rounds): one execution per candidate target area, with the composite rows plus a
stratified sample of existing rows of that area as anchors.

## Result

- Areas: 45 -> **35** (10 composite roots removed, 0 rows left in them).
- Rows: 21,995 -> **21992** (60 topics moved; 3 pre-existing rows — #619, #6430, #17820 —
  absorbed into moved composite canonicals #24830, #24812, #24855 where the swarm confirmed
  the same legal institute).
- Target areas: Bankruptcy Insolvency and Restructuring Law +10, Real Estate Law +9, Evidence Law +6, Corporate Law +5, Criminal Law +5, Procedural Law +5, Contract Law +4, Law of Wrongdoing +3, Personal and Family Law +3, International and Comparative Law +2, Legal Profession and Access to Justice +2, IP Law +2, Jurisprudence and Legal Method +1, Remedies Law +1, Public and Administrative Law +1, Tax and Revenue Law +1.
- Invariants after applying: 0 duplicate locations, 0 URL-convention mismatches,
  0 exact (area, title, path) duplicates, 0 dangling removal references.

## Swarm verdict handling

- 25 rows placed at a swarm-proposed path (accepted `moves`), 35 rows placed in the
  candidate area keeping their existing path (no move proposed).
- Two swarm-proposed absorptions were **rejected on doctrinal grounds**: #24815 into #13831
  (ratification — different institute) and #24843 into #945 (recovery of property —
  different institute). Both rows were moved as standalone topics instead.
- Identical/near-identical wording alone was not treated as duplication anywhere.

## Files

- `deduped.csv` / `deduped.csv.gz` / `deduped_part_00..07.csv` — full published state (row order = `_id`).
- `placements.csv` — per-topic placement ledger (from/to area, path, location, op, execution id, score).
- `changes.csv` — round-5 change log (60 moves + 3 merges).
- `removals.csv` — all removals through round 5 (removed_id -> canonical).
- `audit_summary.json` — totals, swarm execution ids, invariants.
- `area-results-r5/` — raw swarm result for each of the 22 executions.
