# Topic dedupe swarm outputs (2026-12-01)

Results of running the `topic-dedupe-swarm` workflow over all 45 areas of the
digest.law topic taxonomy (24,862 rows).

Pipeline per area: analyst agents (per shard) propose merge/move ops -> adversarial
agent critiques -> grader scores 0-1 (threshold 0.8, max 3 rounds) -> implementer applies
accepted ops. Cross-area merges were forbidden; near-identical wording alone was not
treated as duplication (same-title entries under different doctrinal paths could be
distinct legal institutes, e.g. notice to creditors in bankruptcy vs. contract law).

## Files
- `digest_law_topics_deduped_part{1..8}.csv` - the deduplicated taxonomy, 23,858 rows,
  split into 8 parts (tooling upload size limit). Each part repeats the header row.
  Reassemble with:
  ```bash
  awk 'FNR==1 && NR!=1 {next} {print}' digest_law_topics_deduped_part*.csv > digest_law_topics_deduped.csv
  ```
  Columns identical to the source CSV (title, area, area_type, hierarchy_path,
  location). Note: files here use LF line endings; the Drive copies keep the
  original CRLF and are also available as one gzip file.
- `digest_law_topics_removals.csv` - the 1,004 absorbed rows, each cross-linked to the
  canonical row it was merged into.
- `digest_law_topics_changes.csv` - audit of every applied/dropped op (merge/move,
  before/after, reasons).
- `audit_summary.json` - per-area final scores, round counts, op counts.

Google Drive copies (single-file gzip + 3-part plain CSV): folder
"digest-law topic-swarm dedupe results 2026-12-01".

## Totals
- Rows: 24,862 -> 23,858 (1,004 absorbed; 744 merge ops, 733 move ops applied; 32 ops
  dropped by deterministic re-validation).
- 35 areas finished at or above 0.85; 9 areas ended below the 0.8 threshold after 3
  rounds (see audit_summary.json): Procedural (0.45), Tax (0.45), Personal and Family
  (0.55), Corporate (0.65), Evidence, Insurance, Law of Obligations, Real Estate,
  Remedies (0.75). Their accepted ops were still applied but deserve a human pass.
- Residual same-title pairs within an area (199) were kept deliberately: identical
  wording under different doctrinal paths is not necessarily duplication.
