# Round 9 — Full-Workflow Re-Validation of the 1,012 r8 REVERSE_MERGE Cases (2026-12-10)

## Scope
Round 8 classified 1,012 of the 2,359 absorbed topics as REVERSE_MERGE (restore). This round re-ran **exactly those 1,012** (plus their 553 canonical partners, 553 groups) through the full `topic-dedupe-swarm` workflow (29 executions, 3 models each, adversarial critique round) to determine whether they are actually duplicates (or bad-quality rows) after all, or genuinely distinct doctrines worth restoring.

Baseline commit: `e0a5d8c3cc8e17a4c333e95e297a77c4aca8a6d3` (PR #531, branch `topic-swarm-workflow`). No new duplicate discovery; previously confirmed removals were not reopened; proposal only (PR not merged, taxonomy not overwritten).

## Result
- **CONFIRM_MERGE: 406** — the full workflow re-validated the absorption; the r8 reversal was wrong; these go back to removed.
- **CHANGE_CANONICAL: 89** — equivalent, but to a different (better-placed) group member.
- **REVERSE_MERGE stands: 517** — the swarm proposed no re-absorption (or an adversarial reviewer rejected it, or a regression override applies); these topics are genuinely distinct and stay restored.

## Quality check
Per-execution `rejected_dropped` lists and `score_reasons` were inspected for bad-quality rows: no row was dropped as low-quality, and no removal was confirmed on quality grounds alone. Exec score distribution: {0.45: 1, 0.65: 3, 0.75: 8, 0.85: 7, 0.9: 2, 0.95: 2, 1: 6}.

## Structural fix
r9 re-confirming a reversed id whose r8 group had been re-pointed to it created 15 canonical cycles; the r7-live member of each pair was restored to live (`r9_restored_canons`: ['13', '346', '1342', '3841', '3727', '4112', '4541', '3742', '5541', '4244', '8225', '8192', '14964', '18903', '23221']). After resolution: 0 dangling/cyclic canonicals.

## Revised proposed taxonomy (r9)
- Proposed live topics: **23036**
- Proposed removals: **1826**
- Total reconciles to 24,862. Aggregate trim vs original: **1826 rows (7.34%)**.
- vs r8 proposal (23,516 live / 1,346 removed): +480 removals (406 re-confirmed duplicates + 89 canonical changes - 15 restored canonicals... see audit for exact arithmetic).

## Regression cases
1662→1870 REVERSE_MERGE; 3542→2641 REVERSE_MERGE (Restatement §§ 90 vs 139); 3539→2679 REVERSE_MERGE; 3337 r8 CHANGE_CANONICAL to 3337 (out of r9 scope, unchanged). All preserved.

## Deliverables
- `deduplication_adjudication.csv` (split into parts) — one row per reviewed id, 19-column schema incl. `source_commit`.
- `confirmed_removals.csv` — 406 re-validated removals (the rest of the 1826 proposed removals were r8-confirmed and out of scope).
- `restorations.csv` — 517 rows where the reversal stands, with `r9_signal` (swarm_keep / adversarial reject / regression override).
- `canonical_changes.csv` — 89 canonical changes.
- `proposed_removals.csv`, `proposed_deduped.csv` (parts) + `proposed_deduped.csv.gz` — revised removal map and taxonomy snapshot.
- `audit_summary.json`, `validation_report.json` — all programmatic checks passing.
- `agent-assessments-r9/` — 29 raw swarm results with adversarial critiques preserved.

## Limitations
No body content available; evidence is taxonomy metadata plus multi-model doctrinal analysis. Reversal-standing rows should still receive content-level review before final merge.
