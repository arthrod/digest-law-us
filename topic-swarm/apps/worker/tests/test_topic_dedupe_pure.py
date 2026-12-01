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
    _drop_rejected,
    _plan_text,
    _row_line,
    _row_line_rich,
    _validate_final,
)

ROWS = {
    1: TopicRow(id=1, title="Notice to Creditors", hierarchy_path="Bankruptcy > Notice Requirements", location="https://digest.law/bankruptcy/notice-requirements/notice-to-creditors/"),
    2: TopicRow(id=2, title="Notice to Creditors", hierarchy_path="Notice Requirements", location="https://digest.law/bankruptcy/notice-requirements/notice-to-creditors/"),
    3: TopicRow(id=3, title="Duty to Mitigate", hierarchy_path="", location="https://digest.law/contract-law/duty-to-mitigate/"),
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
    errors = _validate_final(bad, {1, 2, 4})
    assert any("absorbs itself" in e for e in errors)
    assert any("nonexistent #99" in e for e in errors)
    assert any("absorbed twice" in e for e in errors)
    assert any("both canonical and absorbed" in e for e in errors)
    assert any("empty canonical_title" in e for e in errors)
    assert any("empty new_path" in e for e in errors)
    assert any("move #99 does not exist" in e for e in errors)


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
