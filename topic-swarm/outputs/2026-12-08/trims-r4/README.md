# Trims applied (round 4, 2026-12-08)

Swarm confirmation of `trims_proposal.csv` (212 groups / 449 rows proposed for trimming),
run as one `topic-dedupe-swarm` execution per affected area (22 executions, deployment
`digest-topic-swarm`). Only merges the swarm confirmed as the same legal institute were
applied; identical wording alone was not enough (several groups were rejected on exactly
that ground, e.g. distinct UCC sections in Commercial and Trade Law).

## Result

- Rows: 22,045 -> **21,995** (50 rows absorbed by 45 confirmed merges).
- Groups: 45 confirmed, 4 partial, 163 rejected (see `trims_applied.csv`).
- Invariants after applying: 0 duplicate locations, all locations valid digest.law URLs,
  no row both canonical and absorbed, no double-absorption (asserted at assembly).
- Moves proposed by the swarm were NOT applied in this round (trim = removals only).

## Files

- `trims_applied.csv` - per-group verdict (confirmed/partial/rejected), canonical,
  absorbed ids, execution id and final score.
- `area-results-r4/` - raw swarm result per area (execution id in the filename).
- `deduped_part_00..07.csv` / `deduped.csv.gz` - the final deduped taxonomy (21,995 rows),
  parts reassemble with:
  ```bash
  awk 'FNR==1 && NR!=1 {next} {print}' deduped_part_*.csv > deduped.csv
  ```
- `removals.csv` - all absorbed rows so far (rounds 1-3 + trims), cross-linked to canonicals.
- `changes.csv` - full op audit; trim merges carry `trim-r4` in the last column.
- `audit_summary.json` - round-1..3 summary plus a `trims_r4` section (per-area execution
  ids, scores, group verdict counts, row counts).

## Notes

- The deployed revision still mixes soft model-fallback notes into `validation_errors`
  (fixed on the branch in 2a634d9dd4, not yet deployed); the notes are identifiable by the
  `<model>: ValidationError` prefix and were ignored when applying merges.
- `kept_ids` in the deployed revision still includes absorbed rows (same fix pending
  deployment); applied ops were taken from `accepted.merges` / `absorbed_ids` and
  re-validated locally instead.