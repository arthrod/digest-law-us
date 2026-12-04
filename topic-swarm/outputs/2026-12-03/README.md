# Round 2 outputs (2026-12-03/04) — two passes, both preserved

Two independent round-2 passes were run against the same post-pass-1 baseline
(23,858 rows). Both are kept side by side; they are alternative results, not stacked.

## Pass A — "pass-2" full re-run (45 areas, smaller shards)

Second pass of the topic-dedupe-swarm over the pass-1 deduped taxonomy (23,858 rows),
run with a smaller analyst shard budget (100K chars vs 320K in pass 1) so each area got
more analyst agents (72 analyst shards total vs 48), which surfaced duplicates that the
larger-context pass had missed.

- Rows: 23,858 -> 23,483 (375 newly absorbed rows, on top of the 1,004 from pass 1)
- Applied ops: 242 merges, 566 moves; 29 ops dropped on deterministic re-validation
- Cumulative: 24,862 original rows -> 23,483 (1,379 absorbed, 4.5% of the taxonomy)
- All 23,483 regenerated location URLs follow the digest.law slug convention (verified)
- Same-title groups within an area: 199 (post pass 1) -> 102; the remainder are distinct
  legal institutes sharing generic titles (e.g. "definition" pages under different paths)

Files (Pass A):

- `digest_law_topics_deduped_v2_part1..9.csv` — deduped taxonomy, split for transport.
  Each part repeats the CSV header. Reassemble with:
  `awk 'FNR==1 && NR!=1 {next} {print}' digest_law_topics_deduped_v2_part*.csv > digest_law_topics_deduped_v2.csv`
- `digest_law_topics_removals_pass2.csv` — rows absorbed in this pass, with the canonical
  row (id, title, location) each was merged into
- `digest_law_topics_changes_pass2.csv` — full op audit (applied and dropped merges/moves,
  before/after values, reasons)
- `audit_summary_pass2.json` — per-area final scores, rounds, op counts, validation notes

## Pass B — focused round-2 (27 areas with similarity clusters)

Round 1 ([`../2026-12-01/`](../2026-12-01/)) processed each area as a whole, and the large
per-agent context made it hard to spot subtle duplicates. This pass re-ran the same
`topic-dedupe-swarm` workflow with **small, similarity-focused contexts**:

- Sensitive clustering over the 23,858 round-1 survivors (exact-normalized titles,
  title signatures, difflib similarity, strongest-edge union, max 10 rows per cluster)
  produced **2,291 candidate clusters / 7,561 candidate rows** across 27 areas.
  18 areas had zero candidates and were skipped as clean.
- Each area input contains only the candidate rows (cluster-ordered so similar rows sit
  adjacent), packed into up to 8 shards. Same pipeline: analyst -> adversarial -> grader
  (threshold 0.8) -> implementer, max 3 rounds, finalizer with deterministic validation.
- 27 executions on deployment `digest-topic-swarm` (dedupe scoped within each area;
  near-identical wording alone is never treated as duplication without doctrinal
  confirmation).

Results (Pass B):

| Metric | Value |
|---|---|
| Rows in (post round 1) | 23,858 |
| Rows out | **22,013** |
| Rows absorbed in this pass | 1,845 |
| Cumulative (from 24,862 source rows) | 2,849 absorbed (11.5%) |
| Merges applied | 897 |
| Moves applied | 772 |
| Ops dropped on deterministic re-validation | 582 (mostly no-op "retention" statements and moves of absorbed rows) |
| URL collisions resolved by final pass | 18 (5 pre-existing from round 1, 13 created by round-2 moves) |

Final CSV invariants, all verified: 0 malformed URLs, 0 duplicate locations,
0 exact `(area, title, hierarchy_path)` duplicates.

Files (Pass B):

- `deduped.csv` / `deduped_part_00..06.csv` — final taxonomy, same 5 columns as the source
  (`title, area, area_type, hierarchy_path, location`). Parts are byte-slices:
  `cat deduped_part_*.csv > deduped.csv`.
- `removals.csv` — every row absorbed in Pass B, with the canonical row it was merged into
  and the swarm's reason. `reason` ending in "final pass" = deterministic duplicate-location fix.
- `changes.csv` — canonical title/path updates from merges and all applied moves (old + new values).
- `audit_summary.json` — per-area scores, rounds, op counts, drops, workflow validation errors.
- `applied_ops.json` — every applied merge/move and every dropped op with reasons.
- `final_pass_collisions.json` — the 18 duplicate-location fixes with provenance
  (round-1 leftovers vs round-2 move collisions).
- `area-results/<exec-id>__<area>.json` — full per-area swarm results (rounds, critiques,
  grades, accepted plans, rejected ops) straight from the workflow executions.

## Pass B caveats for review

- Areas that finished below the 0.8 grade threshold after 3 rounds: Bankruptcy (0.45),
  Insurance (0.55), Remedies (0.55), International & Comparative (0.45), Criminal (0.75),
  IP (0.75), Jurisprudence (0.75), Law of Wrongdoing (0.75), Tax (0.75). Their accepted
  ops passed deterministic validation but the grader still had reservations — the
  adversarial critiques in `area-results/` explain why.
- 112 same-title row pairs remain within areas (vs 102 after Pass A). Most are doctrinally
  distinct placements (the swarm confirmed them as different institutes); listed for optional review.
- Corporate Law needed a re-fire (first execution died after ~30 min with no trace error,
  likely upstream model API failures; the re-run completed in 14 min).

## Which pass to use

Both passes start from the same 23,858-row baseline, so pick one, not both.
Pass B's candidate-focused clustering surfaced ~5x more confirmed duplicates
(1,845 vs 375 absorbed) and restores the unique-URL invariant of the source data
(the original CSV has 0 duplicate locations). Pass A covered all 45 areas
(including 18 with no similarity candidates) and kept headered, reassemblable CSV parts.
Pass-1 outputs remain in [`../2026-12-01/`](../2026-12-01/).