"""Read-only views of runs: finished top-level runs with a result (the results library, ADR 0046)
and the live runs of the Today brief."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import String, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.modules.agents.flows.models import Flow, FlowRun, FlowRunStep


def _kept() -> Any:
    return (
        FlowRun.status == "done",
        FlowRun.result.is_not(None),
        FlowRun.parent_run_id.is_(None),
    )


async def result_summaries(
    session: AsyncSession,
    *,
    org_id: UUID,
    flow_id: UUID | None,
    before: datetime | None,
    limit: int,
) -> list[tuple[UUID, str, str, datetime]]:
    """(run id, flow name, start of the result, created at), newest first. A rejected review
    (ADR 0052) shows the person's note, maybe empty, never the decision's JSON."""
    text = case(
        (
            FlowRun.result["decision"].astext == "rejected",
            func.coalesce(FlowRun.result["note"].astext, ""),
        ),
        else_=func.coalesce(
            FlowRun.result["text"].astext,
            FlowRun.result["report"].astext,
            FlowRun.result.cast(String),
        ),
    )
    plain = func.replace(text, "**", "")  # no Markdown bold marks in a one-line summary
    stmt = select(FlowRun.id, Flow.name, func.left(plain, 140), FlowRun.created_at)
    stmt = stmt.join(Flow, Flow.id == FlowRun.flow_id)
    stmt = stmt.where(FlowRun.org_id == org_id, Flow.org_id == org_id, *_kept())
    if flow_id is not None:
        stmt = stmt.where(FlowRun.flow_id == flow_id)
    if before is not None:
        stmt = stmt.where(FlowRun.created_at < before)
    stmt = stmt.order_by(FlowRun.created_at.desc(), FlowRun.id.desc()).limit(limit)
    return list((await session.execute(stmt)).all())


async def result_counts(
    session: AsyncSession, *, org_id: UUID
) -> list[tuple[UUID, str, int]]:
    """(flow id, flow name, runs with a result), one row per flow that has any."""
    stmt = (
        select(Flow.id, Flow.name, func.count())
        .join(FlowRun, FlowRun.flow_id == Flow.id)
        .where(Flow.org_id == org_id, FlowRun.org_id == org_id, *_kept())
        .group_by(Flow.id, Flow.name)
        .order_by(Flow.name)
    )
    return list((await session.execute(stmt)).all())


async def live_runs(
    session: AsyncSession, *, org_id: UUID, limit: int
) -> list[tuple[UUID, UUID, str, str, datetime, UUID | None]]:
    """(run id, flow id, flow name, status, last change, waiting review node id) of the runs that run now
    or wait for a person's review (waiting without a wake time), newest first, in one query."""
    review = (
        (FlowRunStep.run_id == FlowRun.id)
        & (FlowRunStep.org_id == org_id)
        & (FlowRunStep.status == "waiting")
        & (FlowRunStep.output["kind"].astext == "review")
    )
    stmt = (
        select(
            FlowRun.id,
            FlowRun.flow_id,
            Flow.name,
            FlowRun.status,
            FlowRun.updated_at,
            FlowRunStep.node_id,
        )
        .join(Flow, Flow.id == FlowRun.flow_id)
        .outerjoin(FlowRunStep, review)
        .where(
            FlowRun.org_id == org_id,
            Flow.org_id == org_id,
            (FlowRun.status == "running")
            | ((FlowRun.status == "waiting") & FlowRun.wake_at.is_(None)),
        )
        .order_by(FlowRun.id.desc())
        .limit(limit)
    )
    return [
        (i, f, n, s, at, node)
        for i, f, n, s, at, node in (await session.execute(stmt)).all()
    ]


async def finished_between(
    session: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    start: datetime,
    end: datetime,
) -> list[tuple[UUID, str, datetime]]:
    """(run id, flow name, finished at) of the person's finished top-level runs."""
    stmt = select(FlowRun.id, Flow.name, FlowRun.finished_at)
    stmt = stmt.join(Flow, Flow.id == FlowRun.flow_id).where(
        FlowRun.org_id == org_id,
        Flow.org_id == org_id,
        or_(FlowRun.user_id == user_id, FlowRun.user_id.is_(None)),
        FlowRun.status == "done",
        FlowRun.parent_run_id.is_(None),
        FlowRun.finished_at >= start,
        FlowRun.finished_at < end,
    )
    return [(i, n, a) for i, n, a in await session.execute(stmt) if a]
