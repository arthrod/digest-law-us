# Trim review + false-duplicate study (round 6, 2026-12-09)

Swarm re-review of every item trimmed in round 4 (45 confirmed merges / 50 absorbed rows) plus a false-duplicate
study of the 167 r4-rejected/partial groups. 22 `topic-dedupe-swarm` executions (deployment
`digest-topic-swarm`, 3 models, max 3 rounds, threshold 0.8), one per area, each fed all 212 trim groups
as hint clusters with BOTH topics of every historical merge (removed row restored from the r3 state for
review). The swarm reviewed both topics of each merge, assessed quality/placement of each, and named the
keeper (accepted `merges[].canonical_id`).

## Result (applied to state: 21,992 -> 21,998 rows, 35 areas, removals 1,866 -> 1,860)

- **Keeper confirmed (keep-canonical)**: 20 of 45 r4 merges re-confirmed as-is (no change).
- **Keeper flipped**: 5 clusters where the swarm judged the r4-absorbed version the better topic and made it the
  canonical again: #3045 over #3337 (Contract), #14541 over #14866 (Wrongful Death), #17275 over #17115
  (Parental Rights), #23307 over #23347 (Remedies), and the Evidence general-principles cluster re-homed under
  #8767 (re-pointing #8759/#8763/#8768; #8764 left live per swarm).
- **False positives reversed (splits)**: 18 r4-absorbed topics restored as standalone topics after the swarm
  found them doctrinally distinct (e.g. MPC 210 vs 2.02; copyright vs patent injunctions; accident vs life
  insurance violation-of-law exceptions; mortgages vs judicial-sale right of redemption).
- **False negatives caught (new merges)**: 13 live rows absorbed into swarm-confirmed keepers that r4 had
  rejected (e.g. #909->#402 claim classification, #6433->#7335 burglary, #9761->#9695 notice of dishonor,
  #21015->#20380 habendum clause, #23957->#23198 consequential damages).
- **Swarm proposals rejected on doctrinal grounds (r4 kept)**: #19895<-#19928 (Enforcement under DSHEA is not
  the same institute as EMA enforcement under FD&C; r4 canonical #19938 stands), #22754<-#22954 ('Effect of'
  vs 'Notice of' unrecorded deeds; r4 canonical #22684 stands), and the #6654 half of the burglary merge
  ('General Principles' under Elements of Crimes is not the burglary institute).
- Transitive re-point: #9983 -> #9695 (via absorbed #9761).

Invariants after applying: 0 duplicate locations, 0 URL-convention mismatches, 0 dangling removal refs, no row both
live and removed (asserted at assembly).

## Files

- `deduped.csv` / `deduped.csv.gz` / `deduped_part_00..07.csv` - full published state (row order = `_id`).
- `changes.csv` - round-6 change log (17 merges, 23 restores, 4 re-points; round=6).
- `removals.csv` - all removals through round 6 (removed_id -> canonical).
- `review.csv` - per-group review ledger: r4 verdict vs r6 swarm verdict vs r6 action for all 212 groups.
- `audit_summary.json` - totals, swarm execution ids and scores, invariants.
- `area-results-r6/` - raw swarm result for each of the 22 executions.