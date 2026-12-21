"""All SQL for calendar blocks. Every query filters by ``org_id``."""

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.modules.calendar.models import CalendarBlock


async def add(session: AsyncSession, rows: Sequence[CalendarBlock]) -> None:
    session.add_all(rows)
    await session.flush()


async def of_user(
    session: AsyncSession, *, org_id: UUID, user_id: UUID, ids: Sequence[UUID]
) -> list[CalendarBlock]:
    """The person's own blocks among ``ids``, earliest first."""
    rows = await session.execute(
        select(CalendarBlock)
        .where(
            CalendarBlock.org_id == org_id,
            CalendarBlock.user_id == user_id,
            CalendarBlock.id.in_(ids),
        )
        .order_by(CalendarBlock.starts_at)
    )
    return list(rows.scalars())


async def upcoming(
    session: AsyncSession, *, org_id: UUID, user_id: UUID, now: datetime, limit: int
) -> list[CalendarBlock]:
    """The person's blocks not over yet (proposed or written), soonest first."""
    rows = await session.execute(
        select(CalendarBlock)
        .where(
            CalendarBlock.org_id == org_id,
            CalendarBlock.user_id == user_id,
            CalendarBlock.status.in_(("proposed", "written")),
            CalendarBlock.ends_at > now,
        )
        .order_by(CalendarBlock.starts_at)
        .limit(limit)
    )
    return list(rows.scalars())


async def between(
    session: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    start: datetime,
    end: datetime,
) -> list[CalendarBlock]:
    """The person's blocks (proposed or written) that touch ``start`` to ``end``, in time order."""
    rows = await session.execute(
        select(CalendarBlock)
        .where(
            CalendarBlock.org_id == org_id,
            CalendarBlock.user_id == user_id,
            CalendarBlock.status.in_(("proposed", "written")),
            CalendarBlock.starts_at < end,
            CalendarBlock.ends_at > start,
        )
        .order_by(CalendarBlock.starts_at)
    )
    return list(rows.scalars())


async def mark_written(session: AsyncSession, *, org_id: UUID, block_id: UUID) -> None:
    await session.execute(
        update(CalendarBlock)
        .where(CalendarBlock.org_id == org_id, CalendarBlock.id == block_id)
        .values(status="written")
    )


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[CalendarBlock]:
    rows = await session.execute(
        select(CalendarBlock)
        .where(CalendarBlock.org_id == org_id)
        .order_by(CalendarBlock.starts_at)
    )
    return list(rows.scalars())
