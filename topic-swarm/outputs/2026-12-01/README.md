# Topic dedupe swarm outputs (2026-12-01)

Results of running the `topic-dedupe-swarm` workflow over all 45 areas of the
digest.law topic taxonomy (24,862 rows).

Pipeline per area: analyst agents (per shard) propose merge/move ops -> adversarial
agent critiques -> grader scores 0-1 (threshold 0.8, max 3 rounds) -> implementer applies
accepted ops. Cross-area merges were forbidden; near-identical wording alone was not
treated as duplication (same-title entries under different doctrinal paths could be
distinct legal institutes).

## Files
- `digest_law_topics_deduped.csv` - deduplicated taxonomy, 23,858 rows (same 5 columns
  as the source CSV). Absorbed duplicates removed; canonical rows and moved rows have
  regenerated hierarchy paths and digest.law URLs.
- `digest_law_topics_removals.csv` - the 1,004 absorbed rows, each cross-linked to the
  canonical row it was merged into.
- `digest_law_topics_changes.csv` - audit of every applied/dropped op (merge/move,
  before/after, reasons).
- `audit_summary.json` - per-area final scores, round counts, op counts.

## Totals
- Rows: 24,862 -> 23,858 (1,004 absorbed; 744 merge ops, 733 move ops applied; 32 ops
  dropped by deterministic re-validation).
- 10 areas finished at or above 0.85; 9 areas ended below the 0.8 threshold after 3
  rounds (see audit_summary.json): Procedural (0.45), Tax (0.45), Personal and Family
  (0.55), Corporate (0.65), Evidence, Insurance, Law of Obligations, Real Estate,
  Remedies (0.75). Their accepted ops were still applied but deserve a human pass.
- Residual same-title pairs within an area (199) were kept deliberately: identical
  wording under different doctrinal paths is not necessarily duplication.
