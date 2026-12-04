# Round 2 — focused swarm re-run (2026-12-03/04)

Round 1 ([`../2026-12-01/`](../2026-12-01/)) processed each area as a whole, and the large
per-agent context made it hard to spot subtle duplicates. Round 2 re-ran the same
`topic-dedupe-swarm` workflow with **small, similarity-focused contexts**:

- Sensitive clustering over the 23,858 round-1 survivors (exact-normalized titles,
  title signatures, difflib similarity, strongest-edge union, max 10 rows per cluster)
  produced **2,291 candidate clusters / 7,561 candidate rows** across 27 areas.
  18 areas had zero candidates and were skipped as clean.
- Each area input contains only the candidate rows (cluster-ordered so similar rows sit
  adjacent), packed into up to 8 shards. Same pipeline: analyst -> adversarial -> grader
  (threshold 0.8) -> implementer, max 3 rounds, finalizer with deterministic validation.
- 27 executions on deployment `digest-topic-swarm` (24,862 source rows unchanged;
  dedupe is scoped within each area; near-identical wording alone is never treated as
  duplication without doctrinal confirmation).

## Results

| Metric | Value |
|---|---|
| Rows in (post round 1) | 23,858 |
| Rows out | **22,013** |
| Rows absorbed in round 2 | 1,845 |
| Cumulative (from 24,862 source rows) | 2,849 absorbed (11.5%) |
| Merges applied | 897 |
| Moves applied | 772 |
| Ops dropped on deterministic re-validation | 582 (mostly no-op "retention" statements and moves of absorbed rows) |
| URL collisions resolved by final pass | 18 (5 pre-existing from round 1, 13 created by round-2 moves) |

Final CSV invariants, all verified: 0 malformed URLs, 0 duplicate locations,
0 exact `(area, title, hierarchy_path)` duplicates.

## Files

- `deduped.csv` / `deduped_part_00..06.csv` — final taxonomy, same 5 columns as the source
  (`title, area, area_type, hierarchy_path, location`). Parts are byte-slices:
  `cat deduped_part_*.csv > deduped.csv`.
- `removals.csv` — every row absorbed in round 2, with the canonical row it was merged into
  and the swarm's reason. `reason` ending in "final pass" = deterministic duplicate-location fix.
- `changes.csv` — canonical title/path updates from merges and all applied moves (old + new values).
- `audit_summary.json` — per-area scores, rounds, op counts, drops, workflow validation errors.
- `applied_ops.json` — every applied merge/move and every dropped op with reasons.
- `final_pass_collisions.json` — the 18 duplicate-location fixes with provenance
  (round-1 leftovers vs round-2 move collisions).
- `area-results/<exec-id>__<area>.json` — full per-area swarm results (rounds, critiques,
  grades, accepted plans, rejected ops) straight from the workflow executions.

## Caveats for review

- Areas that finished below the 0.8 grade threshold after 3 rounds: Bankruptcy (0.45),
  Insurance (0.55), Remedies (0.55), International & Comparative (0.45), Criminal (0.75),
  IP (0.75), Jurisprudence (0.75), Law of Wrongdoing (0.75), Tax (0.75). Their accepted
  ops passed deterministic validation but the grader still had reservations — the
  adversarial critiques in `area-results/` explain why.
- 112 same-title row pairs remain within areas. Most are doctrinally distinct placements
  (the swarm confirmed them as different institutes); they are listed for optional review.
- Corporate Law needed a re-fire (first execution died after ~30 min with no trace error,
  likely upstream model API failures; the re-run completed in 14 min).