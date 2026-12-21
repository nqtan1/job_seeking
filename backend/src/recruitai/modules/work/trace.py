"""A session's trace (research sessions): per step what it asked, what it read (paper, page, quote),
what the model decided and which claims it supports. Built from the step rows and their evidence;
ids and clipped text only, never a prompt. The model call behind a step is not shown: ``ai_calls``
keeps no step id (joining it would take a migration)."""

import json
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.core.errors import NotFound
from recruitai.core.tools import one_line
from recruitai.modules.documents import library
from recruitai.modules.work import repository as repo
from recruitai.modules.work.context import clip
from recruitai.modules.work.models import Evidence, SessionStep
from recruitai.modules.work.schemas import (
    TraceClaim,
    TraceOut,
    TracePassage,
    TraceStep,
)

QUOTE_CHARS = 300
LINE_CHARS = 200


def hits(results: str | None) -> list[dict[str, Any]]:
    """The passages of a ``knowledge_search`` answer (stored shortened, so a cut-off list keeps the
    entries before the cut). Nothing when it does not parse."""
    text = results or ""
    try:
        found = json.loads(text)
    except ValueError:
        found, at, decoder = [], 0, json.JSONDecoder()
        while (at := text.find('{"', at)) >= 0:
            try:
                item, at = decoder.raw_decode(text, at)
            except ValueError:
                break
            found.append(item)
    return [h for h in found if isinstance(h, dict)] if isinstance(found, list) else []


def _inputs(step: SessionStep) -> dict[str, str]:
    return {a["name"]: a["value"] for a in (step.plan or {}).get("inputs", [])}


def _summary(step: SessionStep) -> str | None:
    plan = step.plan
    if not plan:
        return None
    if plan.get("done"):
        return clip(one_line("answer: " + plan.get("answer", "")), LINE_CHARS)
    args = ", ".join(f"{k}={v}" for k, v in _inputs(step).items())
    return clip(one_line(f"{plan.get('tool', '')}({args})"), LINE_CHARS)


def _read(
    step: SessionStep, evidence: list[Evidence], titles: dict[UUID, str | None]
) -> list[TracePassage]:
    kept = {(e.document_id, (e.location or {}).get("page")): e for e in evidence}
    out: list[TracePassage] = []
    for e in evidence:
        page = (e.location or {}).get("page")
        title = e.title or (titles.get(e.document_id) if e.document_id else None)
        out.append(
            TracePassage(
                document_id=e.document_id, url=e.url, title=title, page=page,
                quote=clip(one_line(e.quote), QUOTE_CHARS), evidence_id=e.id,
            )
        )  # fmt: skip
    if step.tool_id == "knowledge_search":
        for h in hits((step.result or {}).get("results")):
            try:
                doc, page = UUID(str(h["document_id"])), int(h["page"])
            except (KeyError, ValueError, TypeError):
                continue
            if (doc, page) in kept:
                continue
            out.append(
                TracePassage(
                    document_id=doc, url=None, page=page, evidence_id=None,
                    title=clip(one_line(str(h.get("title", ""))), LINE_CHARS) or None,
                    quote=clip(one_line(str(h.get("text", ""))), QUOTE_CHARS),
                )
            )  # fmt: skip
    return out


async def build(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, session_id: UUID
) -> TraceOut:
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    if session is None or session.work_id != work_id:
        raise NotFound("Session not found.")
    steps = await repo.steps(db, org_id=org_id, session_id=session_id)
    evidence, claims = await repo.step_proofs(
        db, org_id=org_id, step_ids=[s.id for s in steps]
    )
    titles = await library.titles(
        db, org_id=org_id, ids=[e.document_id for e in evidence if e.document_id]
    )
    out = []
    for s in steps:
        query = _inputs(s).get("query") or next(iter(_inputs(s).values()), "")
        ms = (s.ended_at - s.created_at).total_seconds() * 1000 if s.ended_at else None
        out.append(
            TraceStep.model_validate(
                {
                    "n": s.n,
                    "tool_id": s.tool_id,
                    "state": s.state,
                    "started_at": s.created_at,
                    "ended_at": s.ended_at,
                    "ms": None if ms is None else int(ms),
                    "query": clip(one_line(query), LINE_CHARS) or None,
                    "plan_summary": _summary(s),
                    "passages": _read(
                        s, [e for e in evidence if e.step_id == s.id], titles
                    ),
                    "claims": [
                        TraceClaim(
                            id=c.id,
                            text=clip(one_line(c.text), LINE_CHARS),
                            verified=c.verified,
                            evidence_ids=c.evidence_ids,
                        )
                        for c in claims
                        if c.step_id == s.id
                    ],
                }
            )
        )
    return TraceOut(session_id=session_id, steps=out)
