"""SQL of ``flow_plans`` (ADR 0090). Row-level security: every query binds the org first."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.agents.flows.models import Flow, FlowPlan


async def get_plan(
    session: AsyncSession, *, org_id: UUID, flow_id: UUID
) -> FlowPlan | None:
    await bind_org(session, org_id)
    return await session.scalar(
        select(FlowPlan).where(FlowPlan.org_id == org_id, FlowPlan.flow_id == flow_id)
    )


async def put_plan(
    session: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    flow_id: UUID,
    goal: str,
    ai_per_day: int,
) -> None:
    row = await get_plan(session, org_id=org_id, flow_id=flow_id)
    if row is None:
        row = FlowPlan(org_id=org_id, flow_id=flow_id)
        session.add(row)
    row.user_id, row.goal, row.ai_per_day = user_id, goal, ai_per_day
    await session.flush()


async def planned_flows(
    session: AsyncSession, *, org_id: UUID, limit: int
) -> list[tuple[FlowPlan, Flow]]:
    """Live planned flows, the newest plan first."""
    await bind_org(session, org_id)
    rows = await session.execute(
        select(FlowPlan, Flow)
        .join(Flow, Flow.id == FlowPlan.flow_id)
        .where(FlowPlan.org_id == org_id, Flow.archived_at.is_(None))
        .order_by(FlowPlan.created_at.desc(), FlowPlan.id.desc())
        .limit(limit)
    )
    return [(plan, flow) for plan, flow in rows]


async def plans_for_org(session: AsyncSession, *, org_id: UUID) -> list[FlowPlan]:
    await bind_org(session, org_id)
    rows = await session.scalars(select(FlowPlan).where(FlowPlan.org_id == org_id))
    return list(rows)
