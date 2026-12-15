"""SQL for the rating and note a person leaves on a run (ADR 0052)."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import rows_affected
from recruitai.modules.agents.flows.models import FlowRun


async def set_feedback(
    session: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    rating: int | None,
    note: str | None,
    rated_at: datetime | None,
) -> bool:
    result = await session.execute(
        update(FlowRun)
        .where(FlowRun.id == run_id, FlowRun.org_id == org_id)
        # rating a run is not progress: the stuck sweep and the claim read updated_at
        .values(
            rating=rating,
            feedback=note,
            rated_at=rated_at,
            updated_at=FlowRun.updated_at,
        )
    )
    return rows_affected(result) == 1


async def for_runs(
    session: AsyncSession, *, org_id: UUID, run_ids: list[UUID]
) -> list[tuple[UUID, int | None, str | None]]:
    stmt = select(FlowRun.id, FlowRun.rating, FlowRun.feedback).where(
        FlowRun.org_id == org_id, FlowRun.id.in_(run_ids)
    )
    return [(i, r, f) for i, r, f in (await session.execute(stmt)).all()]


async def latest_notes(
    session: AsyncSession, *, org_id: UUID, flow_id: UUID, limit: int
) -> list[tuple[int, str]]:
    stmt = (
        select(FlowRun.rating, FlowRun.feedback)
        .where(
            FlowRun.org_id == org_id,
            FlowRun.flow_id == flow_id,
            FlowRun.rating.is_not(None),
            FlowRun.feedback.is_not(None),
        )
        .order_by(FlowRun.rated_at.desc(), FlowRun.id.desc())
        .limit(limit)
    )
    rows = (await session.execute(stmt)).all()
    return [(r, f) for r, f in rows if r is not None and f is not None]
