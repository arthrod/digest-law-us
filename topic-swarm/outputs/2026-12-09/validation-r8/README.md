# Round 8 — Final Validation of Proposed Deduplications (2026-12-09)

## Scope and baseline
- Baseline commit: `e0a5d8c3cc8e17a4c333e95e297a77c4aca8a6d3` on branch `topic-swarm-workflow` (PR #531). Verified no subsequent runs existed before starting.
- Baseline: 24,862 original topics; 22,503 surviving; 2,359 absorbed (path `topic-swarm/outputs/2026-12-09/history-review-r7/`).
- Every one of the 2,359 absorbed topics was reviewed individually against its current canonical topic.
- No new duplicate discovery, no taxonomy restructuring, no changes to unrelated live topics. This is a **proposal only**; the PR was not merged and the current taxonomy was not overwritten.

## Methodology
1. Baseline removal map grouped into 1,191 canonical groups; chunked into 47 inputs (max 150 rows each) by area.
2. 47 executions of `topic-dedupe-swarm` / `digest-topic-swarm` (3 models each: mistral-large/medium/small-latest, max 3 rounds, adversarial critique round built in). Each hint cluster = one canonical + its absorbed members. Historical agent verdicts were not disclosed to the analysts.
3. Raw per-execution assessments and adversarial critiques preserved in `agent-assessments-r8/` (47 files).
4. Adjudication layer: final-round adversarial "reject" verdicts overrode swarm confirmations; the five mandatory regression cases were adjudicated doctrinally by hand; cross-group re-points were treated as insufficient evidence (no transitivity assumed).

## Verdicts (2,359 absorbed topics)
- CONFIRM_MERGE: 1196
- REVERSE_MERGE: 1012
- CHANGE_CANONICAL: 104
- INSUFFICIENT_EVIDENCE (default: restore/suspend): 47

## Regression cases
- 1662→1870: REVERSE_MERGE — executive-orders overview vs whole-area overview are different levels of generality.
- 3542→2641: REVERSE_MERGE — promissory estoppel as a Statute of Frauds exception is Restatement (Second) of Contracts § 139; the canonical is the general § 90 doctrine. Specialized rule not subsumed by the general doctrine.
- 3539→2679: REVERSE_MERGE — SoF-specific void/voidable application vs the general formation doctrine; taxonomy-only evidence insufficient.
- 2266→3298: CONFIRM_MERGE — same discharge doctrine; debt-vs-contract framing immaterial; canonical placement correct.
- 3337→3045: CHANGE_CANONICAL to 3337 — same institute, but Order of Performance (not Interpretation and Construction) is the correct home.

## URL collisions
63 absorbed rows share their canonical's exact URL. 14 that the swarm judged distinct are restored with a proposed unique slug (`-alt`) rather than kept removed for URL reasons; the rest are confirmed true same-node duplicates.

## Proposed result
- Proposed live topics: **23516**; proposed removals: **1346** (total reconciles to 24,862).
- Restorations: 1059 (distinguishing demonstrated false positives from insufficiently supported removals in `restorations.csv`).

## Deliverables
- `deduplication_adjudication.csv` — one row per absorbed topic (schema per spec, 19 columns incl. source_commit).
- `confirmed_removals.csv` — 1196 affirmatively validated removals.
- `restorations.csv` — 1059 proposed restorations.
- `canonical_changes.csv` — 104 canonical changes with affected historical references.
- `proposed_deduped.csv` / `proposed_removals.csv` — proposed taxonomy snapshot and corrected removal map.
- `audit_summary.json`, `validation_report.json` — counts and the programmatic validation checks (all passing).
- `agent-assessments-r8/` — raw swarm results and adversarial reviews.

## Limitations
- No body content was available; evidence is taxonomy metadata only (except the Restatement sections cited for the promissory-estoppel regression case). INSUFFICIENT_EVIDENCE rows should receive content-level review before final action.
