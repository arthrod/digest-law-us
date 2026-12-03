# Topic-swarm dedupe pass 2 - 2026-12-03

Second pass of the topic-dedupe-swarm over the pass-1 deduped taxonomy (23,858 rows),
run with a smaller analyst shard budget (100K chars vs 320K in pass 1) so each area got
more analyst agents (72 analyst shards total vs 48), which surfaced duplicates that the
larger-context pass had missed.

## Results

- Rows: 23,858 -> 23,483 (375 newly absorbed rows, on top of the 1,004 from pass 1)
- Applied ops: 242 merges, 566 moves; 29 ops dropped on deterministic re-validation
- Cumulative: 24,862 original rows -> 23,483 (1,379 absorbed, 4.5% of the taxonomy)
- All 23,483 regenerated location URLs follow the digest.law slug convention (verified)
- Same-title groups within an area: 199 (post pass 1) -> 102; the remainder are distinct
  legal institutes sharing generic titles (e.g. "definition" pages under different paths)

## Files

- digest_law_topics_deduped_v2_part1..9.csv - the deduped taxonomy, split for transport.
  Each part repeats the CSV header. Reassemble with:
      awk 'FNR==1 && NR!=1 {next} {print}' digest_law_topics_deduped_v2_part*.csv > digest_law_topics_deduped_v2.csv
- digest_law_topics_removals_pass2.csv - rows absorbed in this pass, with the canonical
  row (id, title, location) each was merged into
- digest_law_topics_changes_pass2.csv - full op audit (applied and dropped merges/moves,
  before/after values, reasons)
- audit_summary_pass2.json - per-area final scores, rounds, op counts, validation notes

Pass-1 outputs remain in ../2026-12-01/.
