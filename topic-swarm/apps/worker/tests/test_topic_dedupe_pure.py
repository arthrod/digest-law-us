"""Pure-function tests for the topic dedupe swarm (no LLM calls, no network)."""

from worker.workflows.topic_dedupe import (
    Critique,
    CritiqueItem,
    FinalMerge,
    FinalPlan,
    MergeOp,
    MoveOp,
    Plan,
    TopicRow,
    _affected_ids,
    _drop_invalid,
    _drop_rejected,
    _is_generic_title,
    _plan_conflicts,
    _plan_text,
    _rejected_targets,
    _row_line,
    _row_line_rich,
    _validate_final,
)

ROWS = {
    1: TopicRow(id=1, title="Notice to Creditors", hierarchy_path="Bankruptcy > Notice Requirements", location="https://digest.law/bankruptcy/notice-requirements/notice-to-creditors/"),
    2: TopicRow(id=2, title="Notice to Creditors", hierarchy_path="Notice Requirements", location="https://digest.law/bankruptcy/notice-requirements/notice-to-creditors/"),
    3: TopicRow(id=3, title="Duty to Mitigate", hierarchy_path="", location="https://digest.law/contract-law/duty-to-mitigate/"),
    7: TopicRow(id=7, title="General Principles", hierarchy_path="Doctrines > A", location="https://digest.law/doctrines/a/general-principles/"),
    8: TopicRow(id=8, title="General Principles", hierarchy_path="Doctrines > B", location="https://digest.law/doctrines/b/general-principles/"),
    9: TopicRow(id=9, title="General Principles", hierarchy_path="Doctrines > A", location="https://digest.law/doctrines/a/general-principles/"),
}


def test_row_lines() -> None:
    assert _row_line(ROWS[1]) == "#1 | Notice to Creditors | https://digest.law/bankruptcy/notice-requirements/notice-to-creditors/"
    assert "(root of area)" in _row_line_rich(ROWS[3])


def test_affected_ids_union() -> None:
    plan = Plan(merges=[MergeOp(canonical_id=1, absorb_ids=[2])], moves=[MoveOp(id=3, new_path="A > B")])
    assert _affected_ids(plan, [[5, 6]]) == {1, 2, 3, 5, 6}


def test_plan_text_renders_ops() -> None:
    plan = Plan(
        merges=[MergeOp(canonical_id=1, absorb_ids=[2], reason="same institute")],
        moves=[],
        notes=["nothing else"],
    )
    text = _plan_text(plan)
    assert "canonical #1 absorbs [2]" in text
    assert "same institute" in text
    assert "(none)" in text


def _final_plan() -> FinalPlan:
    return FinalPlan(
        merges=[
            FinalMerge(
                canonical_id=1,
                absorb_ids=[2],
                canonical_title="Notice to Creditors",
                canonical_path="Bankruptcy > Notice Requirements",
                reason="same institute filed twice",
            )
        ],
        moves=[MoveOp(id=3, new_path="Breach > Remedies", reason="fits there")],
        summary="Merged one duplicate; moved one row.",
    )


def test_validate_ok() -> None:
    assert _validate_final(_final_plan(), set(ROWS), ROWS) == []
    # rows_by_id stays optional for backward compatibility
    assert _validate_final(_final_plan(), set(ROWS)) == []


def test_validate_flags() -> None:
    bad = FinalPlan(
        merges=[
            FinalMerge(canonical_id=1, absorb_ids=[1, 99, 4, 4, 2, 2], canonical_title="X", canonical_path="A", reason="r"),
            FinalMerge(canonical_id=4, absorb_ids=[2], canonical_title="", canonical_path="", reason="r"),
        ],
        moves=[MoveOp(id=99, new_path="", reason="r")],
        summary="bad",
    )
    errors = _validate_final(bad, {1, 2, 4}, ROWS)
    assert any("absorbs itself" in e for e in errors)
    assert any("nonexistent #99" in e for e in errors)
    assert any("absorbed twice" in e for e in errors)
    assert any("both canonical and absorbed" in e for e in errors)
    assert any("empty canonical_title" in e for e in errors)
    assert any("empty new_path" in e for e in errors)
    assert any("move #99 does not exist" in e for e in errors)


def test_validate_records_absorbed_even_for_unknown_canonical() -> None:
    unknown = FinalPlan(
        merges=[FinalMerge(canonical_id=77, absorb_ids=[1, 1], canonical_title="X", canonical_path="A", reason="r")],
        moves=[],
        summary="",
    )
    errors = _validate_final(unknown, {1, 2}, ROWS)
    assert any("canonical #77 does not exist" in e for e in errors)
    assert any("row #1 is absorbed twice" in e for e in errors)


def test_is_generic_title() -> None:
    assert _is_generic_title("General Principles")
    assert _is_generic_title("overview")
    assert not _is_generic_title("Notice to Creditors")


def test_validate_blocks_generic_heading_merge_across_parents() -> None:
    cross = FinalPlan(
        merges=[FinalMerge(canonical_id=7, absorb_ids=[8], canonical_title="General Principles", canonical_path="Doctrines > A", reason="r")],
        moves=[],
        summary="",
    )
    errors = _validate_final(cross, set(ROWS), ROWS)
    assert any("generic heading #8" in e for e in errors)

    same_parent = FinalPlan(
        merges=[FinalMerge(canonical_id=7, absorb_ids=[9], canonical_title="General Principles", canonical_path="Doctrines > A", reason="r")],
        moves=[],
        summary="",
    )
    assert _validate_final(same_parent, set(ROWS), ROWS) == []


def test_validate_flags_noop_move() -> None:
    noop = FinalPlan(merges=[], moves=[MoveOp(id=1, new_path="Bankruptcy > Notice Requirements", reason="r")], summary="")
    errors = _validate_final(noop, set(ROWS), ROWS)
    assert any("no-op" in e for e in errors)


def test_rejected_targets_parses_lenient_formats() -> None:
    critique = Critique(
        verdicts=[
            CritiqueItem(target="merge:1", verdict="reject", note="distinct institutes"),
            CritiqueItem(target="Merge #7", verdict="REJECT", note="spaced hash form"),
            CritiqueItem(target="merge: 9", verdict="Reject", note="spaced colon"),
            CritiqueItem(target="canonical 9", verdict="reject", note="canonical alias"),
            CritiqueItem(target="move:3", verdict="reject", note="unsafe"),
            CritiqueItem(target="merge:2", verdict="modify", note="not a reject"),
        ],
        missed=[],
    )
    assert _rejected_targets({"merge", "canonical"}, critique) == {1, 7, 9}
    assert _rejected_targets({"move"}, critique) == {3}


def test_drop_rejected_removes_rejected_ops() -> None:
    critique = Critique(
        verdicts=[
            CritiqueItem(target="merge:1", verdict="reject", note="distinct institutes"),
            CritiqueItem(target="merge:7", verdict="REJECT", note="case-insensitive verdict"),
            CritiqueItem(target="move:3", verdict="reject", note="unsafe"),
            CritiqueItem(target="merge:9", verdict="modify", note="keep: not a reject"),
        ],
        missed=[],
    )
    final, dropped = _drop_rejected(_final_plan(), critique)
    assert len(dropped) == 2
    assert all(m.canonical_id != 1 for m in final.merges)
    assert all(mv.id != 3 for mv in final.moves)


def test_drop_rejected_noop_on_clean_critique() -> None:
    critique = Critique(verdicts=[CritiqueItem(target="merge:1", verdict="uphold", note="")], missed=[])
    plan = _final_plan()
    final, dropped = _drop_rejected(plan, critique)
    assert final is plan and not dropped


def test_drop_rejected_unrelated_target_is_noop() -> None:
    critique = Critique(verdicts=[CritiqueItem(target="merge:7", verdict="reject", note="n")], missed=[])
    plan = _final_plan()
    final, dropped = _drop_rejected(plan, critique)
    assert not dropped and len(final.merges) == 1 and final is plan


def test_drop_invalid_keeps_valid_ops_and_reports_reasons() -> None:
    mixed = FinalPlan(
        merges=[
            FinalMerge(canonical_id=77, absorb_ids=[1], canonical_title="Ghost", canonical_path="A", reason="r"),
            FinalMerge(canonical_id=1, absorb_ids=[2], canonical_title="Notice to Creditors", canonical_path="Bankruptcy > Notice Requirements", reason="ok"),
        ],
        moves=[
            MoveOp(id=3, new_path="Breach > Remedies", reason="ok"),
            MoveOp(id=99, new_path="X", reason="bad"),
        ],
        summary="",
    )
    kept, reasons = _drop_invalid(mixed, ROWS)
    assert [m.canonical_id for m in kept.merges] == [1]
    assert [mv.id for mv in kept.moves] == [3]
    assert len(reasons) == 2
    assert any("merge #77" in r for r in reasons)
    assert any("move #99" in r for r in reasons)


def test_drop_invalid_releases_rows_absorbed_by_dropped_merges() -> None:
    chain = FinalPlan(
        merges=[
            FinalMerge(canonical_id=77, absorb_ids=[2], canonical_title="Ghost", canonical_path="A", reason="r"),
            FinalMerge(canonical_id=1, absorb_ids=[2], canonical_title="Notice to Creditors", canonical_path="Bankruptcy > Notice Requirements", reason="ok"),
        ],
        moves=[],
        summary="",
    )
    kept, _dropped = _drop_invalid(chain, ROWS)
    assert [m.canonical_id for m in kept.merges] == [1]


def test_drop_invalid_noop_on_clean_plan() -> None:
    clean = _final_plan()
    kept, dropped = _drop_invalid(clean, ROWS)
    assert kept is clean and not dropped


def test_plan_conflicts_flags_multi_shard_issues() -> None:
    twice = Plan(merges=[MergeOp(canonical_id=1, absorb_ids=[2]), MergeOp(canonical_id=3, absorb_ids=[2])], moves=[])
    assert any("absorbed twice" in e for e in _plan_conflicts(twice, {1, 2, 3}))

    cycle = Plan(merges=[MergeOp(canonical_id=1, absorb_ids=[2]), MergeOp(canonical_id=2, absorb_ids=[3])], moves=[])
    assert any("both canonical and absorbed" in e for e in _plan_conflicts(cycle, {1, 2, 3}))


def test_plan_conflicts_clean_plan() -> None:
    plan = Plan(merges=[MergeOp(canonical_id=1, absorb_ids=[2])], moves=[MoveOp(id=3, new_path="A > B")])
    assert _plan_conflicts(plan, {1, 2, 3}) == []

def test_drop_rejected_uppercase_reject_drops_present_merge() -> None:
    critique = Critique(
        verdicts=[CritiqueItem(target="merge:1", verdict="REJECT", note="distinct institutes")],
        missed=[],
    )
    final, dropped = _drop_rejected(_final_plan(), critique)
    assert final.merges == []
    assert len(final.moves) == 1
    assert len(dropped) == 1 and "merge #1" in dropped[0]


def test_drop_rejected_modify_preserves_present_ops() -> None:
    critique = Critique(
        verdicts=[
            CritiqueItem(target="merge:1", verdict="modify", note="better canonical title"),
            CritiqueItem(target="move:3", verdict="Modify", note="tweak path"),
        ],
        missed=[],
    )
    plan = _final_plan()
    final, dropped = _drop_rejected(plan, critique)
    assert final is plan and dropped == []
    assert len(final.merges) == 1 and len(final.moves) == 1
