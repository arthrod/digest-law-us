# Round 2 outputs (2026-12-03/04) — two passes, both preserved

Two independent round-2 passes were run against the same post-pass-1 baseline
(23,858 rows). Both are kept side by side; they are alternative results, not stacked.

> **2026-12-04 review corrections applied.** The Pass B artifacts in this folder were
> corrected per the PR #531 review round of 2026-12-03 (CodeRabbit + gitar-bot findings).
> See the [Review corrections](#review-corrections-2026-12-04) section for the exact list.
> The corrected Pass B taxonomy is the 22,063-row CSV described below.

## Pass A — "pass-2" full re-run (45 areas, smaller shards)

Second pass of the topic-dedupe-swarm over the pass-1 deduped taxonomy (23,858 rows),
run with a smaller analyst shard budget (100K chars vs 320K in pass 1) so each area got
more analyst agents (72 analyst shards total vs 48), which surfaced duplicates that the
larger-context pass had missed.

- Rows: 23,858 -> 23,483 (375 newly absorbed rows, on top of the 1,004 from pass 1)
- Applied ops: 242 merges, 566 moves; 29 ops dropped on deterministic re-validation
- Cumulative: 24,862 original rows -> 23,483 (1,379 absorbed, 5.5% of the taxonomy)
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
  18 areas produced no similarity candidates and were not re-run in this pass;
  not being re-reviewed is not the same as being confirmed duplicate-free.
- Each area input contains only the candidate rows (cluster-ordered so similar rows sit
  adjacent), packed into up to 8 shards. Same pipeline: analyst -> adversarial -> grader
  (threshold 0.8) -> implementer, max 3 rounds, finalizer with deterministic validation.
- 27 executions on deployment `digest-topic-swarm` (dedupe scoped within each area;
  near-identical wording alone is never treated as duplication without doctrinal
  confirmation).

Results (Pass B, **after the 2026-12-04 review corrections**):

| Metric | Value |
|---|---|
| Rows in (post round 1) | 23,858 |
| Rows out | **22,063** |
| Rows absorbed in this pass | 1,816 |
| Cumulative (from 24,862 source rows) | 2,799 absorbed (11.3%) |
| Merges applied | 885 |
| Moves applied | 770 |
| Ops dropped on deterministic re-validation | 582 (mostly no-op "retention" statements and moves of absorbed rows) |
| Ops reverted on review (2026-12-04) | 27 (14 merges, 11 merge-absorptions, 2 moves) |
| Rows restored after review | 50 (29 round-2 absorptions reverted, 21 rows lost in round 1 restored) |

Final CSV invariants, all verified: 0 malformed URLs, 0 duplicate locations,
0 exact `(area, title, hierarchy_path)` duplicates.

Files (Pass B):

- `deduped.csv` / `deduped_part_00..06.csv` — final taxonomy, same 5 columns as the source
  (`title, area, area_type, hierarchy_path, location`). Parts are byte-slices:
  `cat deduped_part_*.csv > deduped.csv`.
- `removals.csv` — every row absorbed in Pass B, with the canonical row it was merged into
  and the swarm's reason. `reason` ending in "final pass" = deterministic duplicate-location fix.
  Every `canonical_location` now resolves to a row in the final CSV (verified).
- `changes.csv` — canonical title/path updates from merges and all applied moves (old + new values).
- `audit_summary.json` — per-area scores, rounds, op counts, drops, workflow validation errors,
  plus the `review_corrections` block.
- `applied_ops.json` — every applied merge/move and every dropped op with reasons, plus the
  `review_corrections` block. The applied `moves` lists contain only moves that actually
  change a row's path; no-op proposals are kept in `dropped` as `move_noop`.
- `final_pass_collisions.json` — the 18 duplicate-location fixes with provenance
  (round-1 leftovers vs round-2 move collisions).
- `area-results/<exec-id>__<area>.json` — full per-area swarm results (rounds, critiques,
  grades, accepted plans, rejected ops) straight from the workflow executions. Their
  `kept_ids` lists are corrected to exclude `absorbed_ids` (the workflow originally
  emitted all input rows as kept; fixed in the workflow code for future runs).

## Review corrections (2026-12-04)

Findings from the 2026-12-03 review round of PR #531 were verified against
`applied_ops.json` one by one and applied where valid:

- **Reverted merges that removed distinct topics** (restored the absorbed rows):
  Law of Obligations agent-rights vs agent-duties (#14053, #14055, #14083, #13872);
  Public/Administrative FD&C enforcement #19928 (scope is not dietary-supplement-only);
  Capital Markets definition merges (#1119, #1130) and estoppel-from-assignment #1149;
  Constitutional Judicial Power #1925; Food and Drug farmers-markets scope #11228;
  International "No Situs Rule" #12346 (opposite of the Situs Rule);
  Evidence declarations of agents #8170; Finance statutory recording provisions #9885;
  Corporate "Pledging Partnership Credit" #4895; Criminal rape subtopics #7459, #7464;
  Real Estate "Notice by Possession" #22193, #22771; Jurisprudence state-specific statutes
  #13524, #13554, #13628; Law of Wrongdoing bailee exceptions #15584;
  Bankruptcy stay-of-proceedings #903 and trustee-removal #127 (11 U.S.C. § 324);
  Personal and Family "Notice to Appear" #16502; Procedural "General Principles" rows
  #18355, #18403, #19000 (absorbed across doctrines into a common-law-writs node).
- **Re-pointed two absorptions**: Statutory Life Estates #22341 now absorbs into
  Statutory Conversion to Life Estates #21114 (not Defeasible Fees #21110);
  "Right to Judgment by Court or Jury" #18887 now absorbs into the surviving specific
  entry #18890 (not the generic "Introduction and Basics" #18860, whose absorption of
  #18890 was reverted).
- **Corrected moves**: "Effectiveness of Assignment" #2402 moved under
  `Third Parties > Assignment of Contractual Rights` (not Third Party Beneficiaries);
  "Idiots and Lunatics" #17319 stays under the incapacity-of-persons path (not
  "Incapacity of Aliens"); Insurance "Construction and Interpretation" #11522 keeps its
  general scope under `Insurance Policies` (move reverted); Constitutional "Article II"
  #1924 restored to `Separation of Powers > Executive Power` (not Articles of
  Confederation).
- **Restored 21 rows lost by round-1 defects**: 10 canonical rows deleted by
  self-absorption and 11 generic-heading rows (e.g. "General Principles") merged across
  unrelated doctrines in the 2026-12-01 pass. Restored by location from the round-1
  removal log; ids are listed in `applied_ops.json` -> `review_corrections.round1_restored_ids`.
- **No-op moves**: the applied `moves` lists no longer contain proposals whose target path
  equals the current path (428 such entries were duplicates of `move_noop` records in
  `dropped`); published move counts now match the actual path changes.
- **Disposition lists**: `kept_ids` in every `area-results/*.json` now excludes absorbed
  rows, and `removals.csv` canonical pointers resolve to rows in the final CSV.
- **Pass A README**: cumulative absorbed percentage corrected to 5.5% (1,379/24,862).

The 2026-12-01 (`../2026-12-01/`) artifacts are kept as the historical round-1 record and
were not rewritten; the two data-loss defects found there are corrected in the final CSV
(see above) and in the workflow code (self-absorption, canonical-also-absorbed, and
generic-heading guards), so they cannot recur in future runs.

## Pass B caveats for review

- Areas that finished below the 0.8 grade threshold after 3 rounds: Bankruptcy (0.45),
  Insurance (0.55), Remedies (0.55), International & Comparative (0.45), Criminal (0.75),
  IP (0.75), Jurisprudence (0.75), Law of Wrongdoing (0.75), Tax (0.75). Their accepted
  ops passed deterministic validation but the grader still had reservations — the
  adversarial critiques in `area-results/` explain why.
- 154 same-title row pairs remain within areas (112 before the review restorations;
  the restored rows re-introduce same-title siblings that are doctrinally distinct).
  Most are doctrinally distinct placements (the swarm confirmed them as different
  institutes); listed for optional review.
- Corporate Law needed a re-fire (first execution died after ~30 min with no trace error,
  likely upstream model API failures; the re-run completed in 14 min).

## Which pass to use

Both passes start from the same 23,858-row baseline, so pick one, not both.
Pass B's candidate-focused clustering absorbed ~5x more rows (1,816 after review
corrections vs 375) and restores the unique-URL invariant of the source data
(the original CSV has 0 duplicate locations). Pass A covered all 45 areas
(including 18 with no similarity candidates) and kept headered, reassemblable CSV parts.
Pass-1 outputs remain in [`../2026-12-01/`](../2026-12-01/).
