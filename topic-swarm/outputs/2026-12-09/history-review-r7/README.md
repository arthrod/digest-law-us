# Full-history trim review + aggregate trim accounting (round 7, 2026-12-09)

Swarm re-review of EVERY item trimmed in all previous rounds (r1 pass-1 1,004 absorptions recovered from the
original pass-1 removals file, plus the 1,860-entry removal map through r6), i.e. all 2,864 historical trims.
The full removal map was reconstructed (removed_id -> canonical, chains resolved to a live keeper) and grouped
into 1,494 canonical clusters; 47 `topic-dedupe-swarm` executions (deployment `digest-topic-swarm`, 3 models,
max 3 rounds, threshold 0.8) were launched over area chunks (max ~190 rows each), each fed its clusters as
hint clusters with BOTH topics of every historical merge. The swarm reviewed both topics of each trim,
assessed the quality/placement of each, and named the keeper (accepted `merges[].canonical_id`).

## Aggregate trim (the answer to "how much do we trim in aggregate")

- Source rows: **24,862** -> live after r7: **22,503** -> **aggregate trim 2,359 rows (9.5%)** across 35 areas.
- Before r7 the trim was 2,864 (11.5%); round 7 restored 487 false duplicates but absorbed 143 new
  confirmed duplicates and re-homed keeper choices, net -505 trimmed.

## Round-7 verdicts on the 1,494 historical trim groups

- **Confirmed (kept as-is)**: 1,037 groups - swarm re-confirmed the historical merge and keeper.
- **Keeper flipped**: 142 groups - swarm assessed both topics and moved the canonical (e.g. duplicate
  Real Estate dower/easement/landlord-tenant pairs re-homed to the better-placed twin; Corporate
  'Common Stock' #6001 -> #3716, 'Quorum Requirements' #4325 -> #3972; Criminal 'Bribery' #6420 -> #7604).
  169 removed rows were restored as keepers (flips).
- **False duplicates reversed (splits)**: 315 groups untouched by any swarm merge -> 487 member rows
  restored as standalone topics (swarm judged the two topics doctrinally distinct).
  8 of those would have collided with a live row's exact URL and were kept trimmed (exact duplicates).
- **New confirmed trims**: 143 live rows absorbed into swarm-confirmed keepers (false negatives of r1-r6).
- **Swarm proposals rejected on doctrinal grounds**: 49 merges (e.g. 'Waiver of Breach as Bar to Damages'
  into "Married Women's Contractual Capacity"; state statutory codes of different states merged together;
  'Place of Tender' into 'Partial Performance'; mortgagee rights into "Mortgagor's Right to Redeem";
  lex loci contractus into lex loci solutionis; 'Custom or Usage' into 'Parol Evidence Rule'; plus 13
  individual cross-institute pairs inside otherwise-valid cluster merges).
- 21 conflicting swarm proposals (row claimed by two keepers) resolved deterministically
  (prefer live keeper, then title similarity, then exec score); 224 real re-points, transitive closure applied.

State: 21,998 -> 22,503 rows; removals 2,864 -> 2,359. Invariants after applying: 0 duplicate locations,
0 URL-convention mismatches, 0 dangling removal refs, no row both live and removed (asserted at assembly).

## Files

- `deduped.csv` / `deduped.csv.gz` / `deduped_part_00..07.csv` - full published state (row order = `_id`).
- `changes.csv` - round-7 change log (143 merges, 648 restores, 224 re-points; round=7).
- `removals.csv` - all removals through round 7 (removed_id -> canonical).
- `review.csv` - per-group review ledger: all 1,494 groups with the r7 verdict (confirmed / flip->keeper / split).
- `audit_summary.json` - aggregate + round totals, swarm execution count and scores, invariants.
- `area-results-r7/` - raw swarm result for each of the 47 executions.
