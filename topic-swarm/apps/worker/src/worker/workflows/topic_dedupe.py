"""Topic deduplication and reorganization swarm for the American Legal Digest taxonomy.

One execution = one area. The swarm pipeline:

  1. analyst agent(s)   - one call per shard (big areas are sharded by URL prefix,
                          duplicate-candidate clusters kept intact): propose
                          merges (duplicate rows absorbed into a canonical row)
                          and moves (misplaced hierarchy rows).
  2. adversarial agent  - red-teams the plan on the affected rows + all
                          candidate clusters: uphold / reject / modify each op,
                          plus missed duplicates.
  3. grader agent        - scores the reviewed plan 0-1.
  4. while score <= threshold and rounds remain:
       implementer agent revises the plan against the critique,
       adversarial re-reviews, grader re-scores.
  5. finalizer agent     - converts the accepted plan into concrete, canonicalized
                          operations; deterministic code validates every id.

Design notes:
  - Duplicate detection is scoped WITHIN an area: a bankruptcy "notice to
    creditors" can never be merged with a contract-law one.
  - Agents receive the digest.law hyperlink per row (it encodes the full
    taxonomy path). Agents have NO web access; URLs are inert text.
  - Identical or near-identical wording alone is never treated as duplication;
    the agents must confirm the same legal institute from doctrinal context.
"""

from __future__ import annotations

import re
from datetime import timedelta
from typing import Literal

from pydantic import BaseModel, Field, field_validator

import mistralai.workflows as workflows
from mistralai.workflows.plugins.mistralai import (
    ChatCompletionRequest,
    SystemMessage,
    UserMessage,
    chat_parse_to_model,
)

# --------------------------------------------------------------------------- #
# Schemas                                                                     #
# --------------------------------------------------------------------------- #


class TopicRow(BaseModel):
    """One taxonomy row (a digest.law topic)."""
    id: int
    title: str
    hierarchy_path: str = ""
    location: str


class AreaInput(BaseModel):
    """Workflow input: one doctrinal area and its rows."""
    area: str
    rows: list[TopicRow]
    """Row id groups, one per analyst shard, covering all rows."""
    shards: list[list[int]] = Field(default_factory=list)
    """Algorithmic near-duplicate candidate clusters (row id groups), hints only."""
    hint_clusters: list[list[int]] = Field(default_factory=list)
    models: list[str] = Field(
        default_factory=lambda: [
            "mistral-medium-latest",
            "mistral-large-latest",
            "mistral-small-latest",
        ]
    )
    max_rounds: int = 3
    grade_threshold: float = 0.8


class MergeOp(BaseModel):
    """Proposed merge: a canonical row absorbs duplicate rows."""
    canonical_id: int
    absorb_ids: list[int] = Field(default_factory=list)
    canonical_title: str | None = None
    canonical_path: str | None = None
    reason: str = ""


class MoveOp(BaseModel):
    """Proposed hierarchy move for one row."""
    id: int
    new_path: str
    reason: str = ""


class Plan(BaseModel):
    """Analyst-proposed merge/move plan for an area (or one shard)."""
    merges: list[MergeOp] = Field(default_factory=list)
    moves: list[MoveOp] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class CritiqueItem(BaseModel):
    """Adversarial verdict on one plan op (merge:<id> / move:<id>)."""
    target: str = Field(
        description="The op this verdict applies to, as `merge:<canonical_id>` for a "
        "merge (e.g. `merge:12`) or `move:<id>` for a move (e.g. `move:3`)."
    )
    verdict: Literal["uphold", "reject", "modify"]
    note: str = ""

    @field_validator("verdict", mode="before")
    @classmethod
    def _normalize_verdict(cls, value: object) -> object:
        """Accept any casing (`Reject`, `UPHOLD`, ...) from the model."""
        if isinstance(value, str):
            lowered = value.strip().lower()
            if lowered in ("uphold", "reject", "modify"):
                return lowered
        return value


class MissedItem(BaseModel):
    """A duplicate the adversarial agent says the plan missed."""
    ids: list[int] = Field(default_factory=list)
    note: str = ""


class Critique(BaseModel):
    """Adversarial review of a plan: per-op verdicts plus missed duplicates."""
    verdicts: list[CritiqueItem] = Field(default_factory=list)
    missed: list[MissedItem] = Field(default_factory=list)


class Grade(BaseModel):
    """Grader score (0-1) with reasons."""
    score: float
    reasons: list[str] = Field(default_factory=list)


class FinalMerge(BaseModel):
    """Finalized merge with concrete canonical title and path."""
    canonical_id: int
    absorb_ids: list[int]
    canonical_title: str
    canonical_path: str
    reason: str = ""


class FinalPlan(BaseModel):
    """Finalized operations for an area, before deterministic validation."""
    merges: list[FinalMerge] = Field(default_factory=list)
    moves: list[MoveOp] = Field(default_factory=list)
    summary: str = ""


class RoundTrace(BaseModel):
    """One adversarial to grade round: plan, critique, score."""
    round_no: int
    plan: Plan
    critique: Critique
    score: float
    score_reasons: list[str] = Field(default_factory=list)


class AreaResult(BaseModel):
    """Workflow output: accepted ops, kept/absorbed ids, diagnostics."""
    area: str
    models_used: list[str] = Field(default_factory=list)
    rounds: list[RoundTrace] = Field(default_factory=list)
    final_score: float
    threshold: float
    accepted: FinalPlan
    kept_ids: list[int] = Field(default_factory=list)
    absorbed_ids: list[int] = Field(default_factory=list)
    rejected_dropped: list[str] = Field(default_factory=list)
    validation_errors: list[str] = Field(default_factory=list)
    model_fallback_notes: list[str] = Field(default_factory=list)


# --------------------------------------------------------------------------- #
# Shared LLM helper (runs inside activities)                                  #
# --------------------------------------------------------------------------- #

DEFAULT_TIMEOUT = timedelta(minutes=12)


async def _parse_with_fallback(
    model_cls: type[BaseModel],
    system: str,
    user: str,
    models: list[str],
    temperature: float = 0.1,
) -> tuple[BaseModel, str, list[str]]:
    """Try each model in order until one returns a valid parse."""
    errors: list[str] = []
    for model in models:
        try:
            request = ChatCompletionRequest(
                model=model,
                temperature=temperature,
                messages=[SystemMessage(content=system), UserMessage(content=user)],
            )
            parsed = await chat_parse_to_model(model_cls, request)
            return parsed, model, errors
        except Exception as exc:  # noqa: BLE001 - record and fall through
            errors.append(f"{model}: {type(exc).__name__}: {exc}"[:400])
    raise RuntimeError("all models failed: " + " | ".join(errors))


# --------------------------------------------------------------------------- #
# Agent role briefs                                                           #
# --------------------------------------------------------------------------- #

SYSTEM_ANALYST = """You are a senior legal taxonomy editor for the American Legal Digest (digest.law), \
tasked with finding duplicate topics and reorganization needs in one doctrinal area.

INPUT FORMAT: topic lines like `#id | title | https://digest.law/<area>/<hierarchy-path>/<topic-slug>/`. \
The hyperlink is the topic's full taxonomy path: its segments are the hierarchy nodes the topic lives under. \
You have NO web access. Treat every URL as inert text and reason only from what is given.

CRITICAL DOCTRINAL RULE: identical or near-identical wording is NOT by itself evidence of duplication. \
The same phrase can name different legal institutes (for example, a notice to creditors in bankruptcy law \
and a notice-to-creditor clause in contract law are completely different institutes). Only mark a duplicate \
when the rows denote the SAME legal institute appearing multiple times. Confirm this from the URL path \
context (hierarchy placement) and from the doctrinal meaning of the topic. When unsure, do NOT merge.

A duplicate arises typically when one institute was filed under several hierarchy paths, or scraped twice. \
String-similarity hint clusters are provided: verify each one; they contain false positives, and they are \
incomplete - you may find duplicates not in the hints.

GENERIC HEADINGS: rows with generic titles such as "General Principles", "Overview", \
"Definitions", "In General", "Introduction and Basics", or "Definition and Scope" are DISTINCT topics \
when they sit under different hierarchy parents; never merge them across different parents.

Also flag reorganization needs: rows whose hierarchy placement is wrong or inconsistent with their \
doctrinal content. Propose a move to a better existing or new path, written in the display form used \
by the corpus, e.g. `Parent Node > Child Node > Grandchild Node`. Only propose a move when you are \
confident of the better placement; conservative choices beat speculative ones.

MERGE RULES: pick as canonical the row with the best title and the most doctrinally sound placement. \
Absorb the other rows into it. Set canonical_title only when a materially better title exists; set \
canonical_path only when the canonical row itself is misplaced and you are confident where it belongs.

Every merge and move MUST carry a reason grounded in the legal substance of the rows involved. \
Respond ONLY with a JSON object matching the requested schema."""


SYSTEM_ADVERSARIAL = """You are an adversarial reviewer of a legal taxonomy deduplication plan. \
Your job is to defeat the plan, not to agree with it. You review for the American Legal Digest (digest.law).

You are given: (a) the plan (merges and moves), (b) the full topic lines of every row the plan touches, \
and (c) all candidate clusters found by string matching for this area.

FORMAT REMINDER: each topic line is `#id | title | hierarchy path | https://digest.law/...`. \
The hyperlink encodes the topic's full taxonomy path. You have NO web access; treat URLs as inert text.

Hunt for:
1. FALSE MERGES - the merged rows look similar but are DIFFERENT legal institutes (the classic trap: \
identical wording, different doctrine). A merge is only correct if the rows are the same institute.
2. BAD CANONICAL CHOICE - a worse-titled or worse-placed row was kept as canonical, or the proposed \
canonical_title/canonical_path is inferior or wrong.
3. UNSAFE MOVES - a move to a path that does not fit the topic's doctrinal content, or moves that \
lose information.
4. MISSED DUPLICATES - candidate clusters (or visible near-identical rows) that the plan fails to merge.
5. INCOHERENCE - ids that do not exist in the provided lines, a row absorbed twice, a canonical row \
that is itself absorbed elsewhere, or contradictions between ops.

For every merge and move in the plan give a verdict: `uphold`, `reject`, or `modify` (with a concrete \
note; for `modify`, say exactly what to change). In `target`, identify each op as `merge:<canonical_id>` \
for a merge (e.g. `merge:12`) or `move:<id>` for a move (e.g. `move:3`). Then list missed duplicates \
with the row ids involved. \
Judge by legal substance, not string similarity. Respond ONLY with a JSON object matching the schema."""


SYSTEM_GRADER = """You grade a legal taxonomy deduplication plan for the American Legal Digest on a \
0-1 scale, after adversarial review.

Given: the plan, the adversarial critique, and area statistics. Grade the CURRENT plan state (the \
plan as it stands, considering which critique verdicts show real problems):

- Start at 1.0.
- Each merge the critique justifiably rejects as a false merge (different legal institutes merged): \
subtract 0.15 each.
- Each missed duplicate the critique justifiably identifies: subtract 0.05 each, capped at -0.2 total.
- Each upheld bad canonical choice, unsafe move, or incoherence: subtract 0.05 each, capped at -0.2.
- Consistency of the overall reorganization judgment: subtract up to 0.15 for sloppy, contradictory, \
or unjustified ops.
- Add nothing for critique verdicts that are themselves wrong; you judge the critique too.

The score must reflect expected precision of the plan on THIS area: 1.0 = flawless, 0.8 = good enough \
to implement, below 0.8 = must be revised. Respond ONLY with a JSON object matching the schema."""


SYSTEM_IMPLEMENTER = """You are the implementation agent of a legal taxonomy deduplication pipeline for \
the American Legal Digest. A plan was graded at or below the acceptance threshold after adversarial \
review. Your job: produce the REVISED plan that fixes every valid objection.

Given: the current plan, the adversarial critique, and the full topic lines of every affected row \
(`#id | title | hierarchy path | hyperlink`). You have NO web access; URLs are inert path text.

Rules:
- Apply every `reject` verdict: remove that merge/move entirely (do not re-add it).
- Apply every `modify` verdict: change the op exactly as the note requires, when the note is legally \
sound; if the note is wrong, keep the op and say why in `notes`.
- Add merges for every `missed` item that truly is the same legal institute (remember: identical \
wording alone is not duplication; confirm the institute).
- Never merge rows that are different legal institutes. Never invent rows or ids. Keep every op's \
reason. Keep all untouched ops from the current plan unchanged.
Respond ONLY with a JSON object matching the schema."""


SYSTEM_FINALIZER = """You are the final implementation agent of a legal taxonomy deduplication pipeline \
for the American Legal Digest. The accepted plan has passed adversarial review. Produce the concrete, \
finalized operations.

Given: the accepted plan, and the full lines of every affected row: \
`#id | title | hierarchy path (display form) | hyperlink`. You have NO web access; URLs are inert text.

For EVERY merge in the plan output a finalized merge:
- canonical_id: the canonical row id (from the plan; fix it if the critique showed a better choice).
- absorb_ids: the rows absorbed into the canonical, EXCLUDING the canonical itself.
- canonical_title: the FINAL title (usually the canonical row's own title; a better one only if the \
plan proposed it).
- canonical_path: the FINAL hierarchy path in display form `Parent > Child` (usually the canonical \
row's own path; the plan's canonical_path when it proposed a better placement).
- reason: one grounded sentence.

For EVERY move in the plan output the move with its final `new_path` in display form.
Do not drop ops, do not invent ids, do not add new ops beyond the plan. Write a 2-3 sentence summary \
of what the reorganization does for this area. Respond ONLY with a JSON object matching the schema."""


# --------------------------------------------------------------------------- #
# Activities                                                                  #
# --------------------------------------------------------------------------- #


@workflows.activity(start_to_close_timeout=DEFAULT_TIMEOUT, retry_policy_max_attempts=2)
async def analyst_agent(prompt: str, models: list[str]) -> tuple[Plan, str, list[str]]:
    plan, model, errs = await _parse_with_fallback(Plan, SYSTEM_ANALYST, prompt, models)
    return plan, model, errs  # type: ignore[return-value]


@workflows.activity(start_to_close_timeout=DEFAULT_TIMEOUT, retry_policy_max_attempts=2)
async def adversarial_agent(prompt: str, models: list[str]) -> tuple[Critique, str, list[str]]:
    critique, model, errs = await _parse_with_fallback(Critique, SYSTEM_ADVERSARIAL, prompt, models)
    return critique, model, errs  # type: ignore[return-value]


@workflows.activity(start_to_close_timeout=DEFAULT_TIMEOUT, retry_policy_max_attempts=2)
async def grader_agent(prompt: str, models: list[str]) -> tuple[Grade, str, list[str]]:
    grade, model, errs = await _parse_with_fallback(Grade, SYSTEM_GRADER, prompt, models)
    return grade, model, errs  # type: ignore[return-value]


@workflows.activity(start_to_close_timeout=DEFAULT_TIMEOUT, retry_policy_max_attempts=2)
async def implementer_agent(prompt: str, models: list[str]) -> tuple[Plan, str, list[str]]:
    plan, model, errs = await _parse_with_fallback(Plan, SYSTEM_IMPLEMENTER, prompt, models)
    return plan, model, errs  # type: ignore[return-value]


@workflows.activity(start_to_close_timeout=DEFAULT_TIMEOUT, retry_policy_max_attempts=2)
async def finalizer_agent(prompt: str, models: list[str]) -> tuple[FinalPlan, str, list[str]]:
    final, model, errs = await _parse_with_fallback(FinalPlan, SYSTEM_FINALIZER, prompt, models)
    return final, model, errs  # type: ignore[return-value]


# --------------------------------------------------------------------------- #
# Deterministic helpers (pure; usable in workflow code)                       #
# --------------------------------------------------------------------------- #


def _row_line(row: TopicRow) -> str:
    return f"#{row.id} | {row.title} | {row.location}"


def _row_line_rich(row: TopicRow) -> str:
    path = row.hierarchy_path or "(root of area)"
    return f"#{row.id} | {row.title} | {path} | {row.location}"


def _plan_text(plan: Plan) -> str:
    parts = ["MERGES:"]
    if not plan.merges:
        parts.append("  (none)")
    for m in plan.merges:
        extra = []
        if m.canonical_title:
            extra.append(f"canonical_title={m.canonical_title}")
        if m.canonical_path:
            extra.append(f"canonical_path={m.canonical_path}")
        parts.append(
            f"  - canonical #{m.canonical_id} absorbs {m.absorb_ids}"
            + (f" ({'; '.join(extra)})" if extra else "")
            + f" | reason: {m.reason}"
        )
    parts.append("MOVES:")
    if not plan.moves:
        parts.append("  (none)")
    for mv in plan.moves:
        parts.append(f"  - #{mv.id} -> {mv.new_path} | reason: {mv.reason}")
    if plan.notes:
        parts.append("NOTES:")
        parts.extend(f"  - {n}" for n in plan.notes)
    return "\n".join(parts)


def _critique_text(critique: Critique) -> str:
    parts = ["VERDICTS:"]
    if not critique.verdicts:
        parts.append("  (none)")
    for v in critique.verdicts:
        parts.append(f"  - {v.target}: {v.verdict} | {v.note}")
    parts.append("MISSED DUPLICATES:")
    if not critique.missed:
        parts.append("  (none)")
    for ms in critique.missed:
        parts.append(f"  - ids {ms.ids} | {ms.note}")
    return "\n".join(parts)


def _affected_ids(plan: Plan, hint_clusters: list[list[int]]) -> set[int]:
    ids: set[int] = set()
    for m in plan.merges:
        ids.add(m.canonical_id)
        ids.update(m.absorb_ids)
    for mv in plan.moves:
        ids.add(mv.id)
    for c in hint_clusters:
        ids.update(c)
    return ids



_TARGET_RE = re.compile(r"^\s*(merge|canonical|move)\b\D*(\d+)", re.IGNORECASE)

GENERIC_TITLES = {
    "general principles",
    "overview",
    "definitions",
    "in general",
    "definition and scope",
    "introduction and scope",
    "introduction and basics",
    "scope",
    "definition",
}


def _is_generic_title(title: str) -> bool:
    return title.strip().lower() in GENERIC_TITLES


def _rejected_targets(kinds: set[str], critique: Critique) -> set[int]:
    """Ids of ops the adversarial agent rejected. Lenient with target formats:
    accepts `merge:12`, `merge: 12`, `Merge #12`, `canonical 12`, `move #3`, ..."""
    out: set[int] = set()
    for v in critique.verdicts:
        if v.verdict.strip().lower() != "reject":
            continue
        m = _TARGET_RE.match(v.target)
        if m and m.group(1).lower() in kinds:
            out.add(int(m.group(2)))
    return out


def _drop_rejected(final: FinalPlan, critique: Critique) -> tuple[FinalPlan, list[str]]:
    """Deterministically drop ops the adversarial agent rejected (safety net:
    a plan can clear the grade threshold while still carrying rejected ops)."""
    rej_merges = _rejected_targets({"merge", "canonical"}, critique)
    rej_moves = _rejected_targets({"move"}, critique)
    dropped: list[str] = []
    merges = []
    for m in final.merges:
        if m.canonical_id in rej_merges:
            dropped.append(f"merge #{m.canonical_id} (absorbs {m.absorb_ids})")
        else:
            merges.append(m)
    moves = []
    for mv in final.moves:
        if mv.id in rej_moves:
            dropped.append(f"move #{mv.id} -> {mv.new_path}")
        else:
            moves.append(mv)
    if dropped:
        return FinalPlan(merges=merges, moves=moves, summary=final.summary), dropped
    return final, dropped


def _merge_errors(
    m: FinalMerge,
    all_ids: set[int],
    all_canonicals: set[int],
    absorbed: set[int],
    rows_by_id: dict[int, TopicRow],
) -> list[str]:
    errors: list[str] = []
    if m.canonical_id not in all_ids:
        errors.append(f"merge canonical #{m.canonical_id} does not exist")
    if not m.absorb_ids:
        errors.append(f"merge #{m.canonical_id} absorbs nothing")
    if m.canonical_id in m.absorb_ids:
        errors.append(f"merge #{m.canonical_id} absorbs itself")
    for a in m.absorb_ids:
        if a not in all_ids:
            errors.append(f"merge #{m.canonical_id} absorbs nonexistent #{a}")
        elif a in absorbed:
            errors.append(f"row #{a} is absorbed twice")
        elif a in all_canonicals:
            errors.append(f"row #{a} is both canonical and absorbed")
        else:
            absorbed.add(a)
    if not m.canonical_title.strip():
        errors.append(f"merge #{m.canonical_id} has empty canonical_title")
    if not m.canonical_path.strip():
        errors.append(f"merge #{m.canonical_id} has empty canonical_path")
    canon_row = rows_by_id.get(m.canonical_id)
    if canon_row is not None and _is_generic_title(canon_row.title):
        for a in m.absorb_ids:
            row = rows_by_id.get(a)
            if (
                row is not None
                and _is_generic_title(row.title)
                and row.hierarchy_path.strip() != canon_row.hierarchy_path.strip()
            ):
                errors.append(
                    f"merge #{m.canonical_id} merges generic heading #{a} "
                    "across different hierarchy parents"
                )
    return errors


def _move_errors(
    mv: MoveOp,
    all_ids: set[int],
    absorbed: set[int],
    rows_by_id: dict[int, TopicRow],
) -> list[str]:
    errors: list[str] = []
    if mv.id not in all_ids:
        errors.append(f"move #{mv.id} does not exist")
    elif mv.id in absorbed:
        errors.append(f"move #{mv.id} targets an absorbed row")
    if not mv.new_path.strip():
        errors.append(f"move #{mv.id} has empty new_path")
    row = rows_by_id.get(mv.id)
    if row is not None and mv.new_path.strip() == row.hierarchy_path.strip():
        errors.append(f"move #{mv.id} is a no-op (new path equals current path)")
    return errors


def _validate_final(
    final: FinalPlan,
    all_ids: set[int],
    rows_by_id: dict[int, TopicRow] | None = None,
) -> list[str]:
    errors: list[str] = []
    rows_by_id = rows_by_id or {}
    all_canonicals = {m.canonical_id for m in final.merges}
    absorbed: set[int] = set()
    for m in final.merges:
        errors.extend(_merge_errors(m, all_ids, all_canonicals, absorbed, rows_by_id))
    for mv in final.moves:
        errors.extend(_move_errors(mv, all_ids, absorbed, rows_by_id))
    return errors


def _drop_invalid(
    final: FinalPlan, rows_by_id: dict[int, TopicRow]
) -> tuple[FinalPlan, list[str]]:
    """Deterministically drop ops that still fail validation after the repair
    round, so an invalid plan is never returned as accepted. Survivors are
    kept in plan order (first come, first kept) and the pass repeats until no
    more merges drop, so rows absorbed only by dropped merges become
    claimable by later merges."""
    all_ids = set(rows_by_id)
    dropped: list[str] = []
    kept_merges = list(final.merges)
    while True:
        all_canonicals = {m.canonical_id for m in kept_merges}
        absorbed: set[int] = set()
        survivors: list[FinalMerge] = []
        for m in kept_merges:
            # Pass a copy: _merge_errors mutates `absorbed` while checking, but
            # a merge that gets dropped must not claim its rows, so later
            # merges can absorb them on the next pass.
            errs = _merge_errors(m, all_ids, all_canonicals, set(absorbed), rows_by_id)
            if errs:
                dropped.append(
                    f"merge #{m.canonical_id} (absorbs {m.absorb_ids}): " + "; ".join(errs[:3])
                )
            else:
                survivors.append(m)
                absorbed.update(m.absorb_ids)
        if len(survivors) == len(kept_merges):
            kept_moves: list[MoveOp] = []
            for mv in final.moves:
                errs = _move_errors(mv, all_ids, absorbed, rows_by_id)
                if errs:
                    dropped.append(f"move #{mv.id} -> {mv.new_path}: " + "; ".join(errs[:3]))
                else:
                    kept_moves.append(mv)
            if not dropped:
                return final, []
            return FinalPlan(merges=survivors, moves=kept_moves, summary=final.summary), dropped
        kept_merges = survivors


def _plan_conflicts(plan: Plan, all_ids: set[int]) -> list[str]:
    """Structural conflicts in a combined (multi-shard) plan, before review."""
    errors: list[str] = []
    canonicals = {m.canonical_id for m in plan.merges}
    absorbed: set[int] = set()
    for m in plan.merges:
        if m.canonical_id not in all_ids:
            errors.append(f"merge canonical #{m.canonical_id} does not exist")
        if m.canonical_id in m.absorb_ids:
            errors.append(f"merge #{m.canonical_id} absorbs itself")
        for a in m.absorb_ids:
            if a not in all_ids:
                errors.append(f"merge #{m.canonical_id} absorbs nonexistent #{a}")
            elif a in absorbed:
                errors.append(f"row #{a} is absorbed twice")
            elif a in canonicals:
                errors.append(f"row #{a} is both canonical and absorbed")
            else:
                absorbed.add(a)
    for mv in plan.moves:
        if mv.id not in all_ids:
            errors.append(f"move #{mv.id} does not exist")
        elif mv.id in absorbed:
            errors.append(f"move #{mv.id} targets an absorbed row")
    return errors


# --------------------------------------------------------------------------- #
# The workflow                                                                #
# --------------------------------------------------------------------------- #


@workflows.workflow.define(
    name="topic-dedupe-swarm",
    execution_timeout=timedelta(hours=2),
    search_keys=["area"],
)
class TopicDedupeSwarmWorkflow:
    """Runs the dedupe swarm for one area (search key: area)."""
    @workflows.workflow.entrypoint
    async def run(self, data: AreaInput) -> AreaResult:
        models = data.models or ["mistral-medium-latest"]
        rows_by_id = {r.id: r for r in data.rows}
        all_ids = set(rows_by_id)
        shards = data.shards or [[r.id for r in data.rows]]
        models_used: list[str] = []
        soft_errors: list[str] = []

        # --- 1. analyst: one call per shard -------------------------------- #
        plan = Plan()
        for idx, shard_ids in enumerate(shards):
            lines = "\n".join(_row_line(rows_by_id[i]) for i in shard_ids if i in rows_by_id)
            shard_hints = [c for c in data.hint_clusters if any(i in set(shard_ids) for i in c)]
            hints_text = (
                "\n".join(f"  - cluster {c}" for c in shard_hints) or "  (none)"
            )
            shard_note = (
                " (a large area split by hierarchy prefix; verify candidates fully, "
                "flag anything else you can see)"
                if len(shards) > 1
                else ""
            )
            prompt = (
                f"AREA: {data.area}\n"
                f"SHARD: {idx + 1} of {len(shards)}{shard_note}\n"
                f"CANDIDATE CLUSTERS (string-matching hints, verify each):\n{hints_text}\n\n"
                f"TOPIC LINES ({len(shard_ids)}):\n{lines}\n\n"
                "Produce the deduplication and reorganization plan for these lines."
            )
            shard_plan, model, errs = await analyst_agent(prompt, models)
            plan.merges.extend(shard_plan.merges)
            plan.moves.extend(shard_plan.moves)
            plan.notes.extend(shard_plan.notes)
            if model not in models_used:
                models_used.append(model)
            soft_errors.extend(f"analyst shard {idx + 1} {e}" for e in errs)

        # --- 2-4. adversarial -> grade -> revise loop ----------------------- #
        rounds: list[RoundTrace] = []
        score = 0.0
        critique = Critique()
        score_reasons: list[str] = []
        affected = sorted(_affected_ids(plan, data.hint_clusters))

        for round_no in range(1, data.max_rounds + 1):
            affected_lines = "\n".join(
                _row_line_rich(rows_by_id[i]) for i in affected if i in rows_by_id
            )
            conflicts = _plan_conflicts(plan, all_ids)
            conflicts_text = (
                "\n\nKNOWN STRUCTURAL CONFLICTS in the current plan (from combining "
                "shard plans; the plan must resolve them):\n"
                + "\n".join(f"  - {c}" for c in conflicts)
                if conflicts
                else ""
            )
            adv_prompt = (
                f"AREA: {data.area}\n\nPLAN UNDER REVIEW:\n{_plan_text(plan)}\n\n"
                f"AFFECTED ROWS ({len(affected)}):\n{affected_lines}\n"
                f"{conflicts_text}\n\n"
                "Review the plan."
            )
            critique, model, errs = await adversarial_agent(adv_prompt, models)
            if model not in models_used:
                models_used.append(model)
            soft_errors.extend(f"adversarial r{round_no} {e}" for e in errs)

            rejected = [v for v in critique.verdicts if v.verdict == "reject"]
            missed_n = len(critique.missed)
            grade_prompt = (
                f"AREA: {data.area} ({len(data.rows)} topics, "
                f"{len(data.hint_clusters)} candidate clusters, {len(affected)} affected rows)\n\n"
                f"CURRENT PLAN:\n{_plan_text(plan)}\n\n"
                f"ADVERSARIAL CRITIQUE:\n{_critique_text(critique)}\n\n"
                f"STATS: {len(plan.merges)} merges, {len(plan.moves)} moves, "
                f"{len(rejected)} rejected ops, {missed_n} missed-duplicate claims.\n\n"
                "Grade the current plan."
            )
            grade, model, errs = await grader_agent(grade_prompt, models)
            if model not in models_used:
                models_used.append(model)
            soft_errors.extend(f"grader r{round_no} {e}" for e in errs)
            score = max(0.0, min(1.0, grade.score))
            score_reasons = grade.reasons
            rounds.append(
                RoundTrace(
                    round_no=round_no, plan=plan, critique=critique,
                    score=score, score_reasons=score_reasons,
                )
            )
            if score > data.grade_threshold:
                break
            if round_no == data.max_rounds:
                break

            affected = sorted(_affected_ids(plan, data.hint_clusters))
            affected_lines = "\n".join(
                _row_line_rich(rows_by_id[i]) for i in affected if i in rows_by_id
            )
            revise_prompt = (
                f"AREA: {data.area}\n\nCURRENT PLAN:\n{_plan_text(plan)}\n\n"
                f"ADVERSARIAL CRITIQUE:\n{_critique_text(critique)}\n\n"
                f"AFFECTED ROWS ({len(affected)}):\n{affected_lines}\n\n"
                "Produce the revised plan."
            )
            plan, model, errs = await implementer_agent(revise_prompt, models)
            if model not in models_used:
                models_used.append(model)
            soft_errors.extend(f"implementer r{round_no} {e}" for e in errs)

        # --- 5. finalizer ---------------------------------------------------- #
        affected = sorted(_affected_ids(plan, data.hint_clusters))
        affected_lines = "\n".join(
            _row_line_rich(rows_by_id[i]) for i in affected if i in rows_by_id
        )
        final_prompt = (
            f"AREA: {data.area}\n\nACCEPTED PLAN (final score {score:.2f}):\n"
            f"{_plan_text(plan)}\n\n"
            "FINAL ADVERSARIAL CRITIQUE (apply its sound `modify` notes; "
            "drop every op it `reject`ed; keep the rest):\n"
            f"{_critique_text(critique)}\n\n"
            f"AFFECTED ROWS ({len(affected)}):\n{affected_lines}\n\n"
            "Produce the finalized operations."
        )
        final, model, errs = await finalizer_agent(final_prompt, models)
        if model not in models_used:
            models_used.append(model)
        soft_errors.extend(f"finalizer {e}" for e in errs)

        # --- 6. deterministic validation + one repair round ------------------- #
        validation_errors = _validate_final(final, all_ids, rows_by_id)
        if validation_errors:
            rejected_ops = "FINALIZED MERGES:\n" + "\n".join(
                f"  - canonical #{m.canonical_id} absorbs {m.absorb_ids} "
                f"as `{m.canonical_title}` at `{m.canonical_path}`"
                for m in final.merges
            ) + "\nFINALIZED MOVES:\n" + (
                "\n".join(f"  - #{mv.id} -> {mv.new_path}" for mv in final.moves)
                or "  (none)"
            )
            repair_prompt = (
                f"AREA: {data.area}\n\nPREVIOUS FINALIZED OPS (REJECTED):\n{rejected_ops}\n\n"
                f"PREVIOUS OUTPUT ERRORS:\n"
                + "\n".join(f"  - {e}" for e in validation_errors[:40])
                + f"\n\nAFFECTED ROWS ({len(affected)}):\n{affected_lines}\n\n"
                "Fix the errors and produce corrected finalized operations."
            )
            final, model, errs = await finalizer_agent(repair_prompt, models)
            if model not in models_used:
                models_used.append(model)
            soft_errors.extend(f"finalizer-repair {e}" for e in errs)
            validation_errors = _validate_final(final, all_ids, rows_by_id)

        final, rejected_dropped = _drop_rejected(final, critique)
        validation_errors = _validate_final(final, all_ids, rows_by_id)
        if validation_errors:
            # Never return an invalid plan as accepted: deterministically drop
            # the ops that still fail validation.
            final, invalid_dropped = _drop_invalid(final, rows_by_id)
            rejected_dropped = rejected_dropped + invalid_dropped
            validation_errors = _validate_final(final, all_ids, rows_by_id)

        absorbed = sorted({a for m in final.merges for a in m.absorb_ids})
        absorbed_set = set(absorbed)
        kept_ids = [r.id for r in data.rows if r.id not in absorbed_set]

        return AreaResult(
            area=data.area,
            models_used=models_used,
            rounds=rounds,
            final_score=score,
            threshold=data.grade_threshold,
            accepted=final,
            kept_ids=kept_ids,
            absorbed_ids=absorbed,
            rejected_dropped=rejected_dropped,
            validation_errors=validation_errors,
            model_fallback_notes=soft_errors,
        )
