"""Finished top-level runs that produced a result, for the results library (ADR 0046)."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import String, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.modules.agents.flows.models import Flow, FlowRun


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
        else_=func.coalesce(FlowRun.result["text"].astext, FlowRun.result.cast(String)),
    )
    stmt = select(FlowRun.id, Flow.name, func.left(text, 140), FlowRun.created_at)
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
