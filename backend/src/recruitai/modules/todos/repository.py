"""All SQL for the checklist. Every query filters by ``org_id`` and, for a person, ``user_id``.
Each binds the org first: the table is under row-level security (ADR 0055)."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.todos.models import Todo


async def listed(
    session: AsyncSession, *, org_id: UUID, user_id: UUID, done_since: datetime
) -> list[Todo]:
    """What is still open, and what was done since ``done_since``, oldest first."""
    await bind_org(session, org_id)
    rows = await session.execute(
        select(Todo)
        .where(
            Todo.org_id == org_id,
            Todo.user_id == user_id,
            or_(Todo.done_at.is_(None), Todo.done_at >= done_since),
        )
        .order_by(Todo.created_at, Todo.id)
    )
    return list(rows.scalars())


async def open_locked(
    session: AsyncSession, *, org_id: UUID, user_id: UUID
) -> list[Todo]:
    """The open lines, after a per-person lock (released at commit): two adds at once cannot both
    take the last place, nor add the same line twice."""
    await bind_org(session, org_id)
    key = func.hashtextextended(f"todos:{org_id}:{user_id}", 0)
    await session.execute(select(func.pg_advisory_xact_lock(key)))
    rows = await session.execute(
        select(Todo).where(
            Todo.org_id == org_id, Todo.user_id == user_id, Todo.done_at.is_(None)
        )
    )
    return list(rows.scalars())


async def add(session: AsyncSession, row: Todo) -> None:
    await bind_org(session, row.org_id)
    session.add(row)
    await session.flush()
    await session.refresh(row)  # server-side created_at


async def set_done(
    session: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    todo_id: UUID,
    at: datetime | None,
) -> bool:
    await bind_org(session, org_id)
    stmt = (
        update(Todo)
        .where(Todo.org_id == org_id, Todo.user_id == user_id, Todo.id == todo_id)
        .values(done_at=at)
        .returning(Todo.id)
    )
    return (await session.execute(stmt)).first() is not None


async def remove(
    session: AsyncSession, *, org_id: UUID, user_id: UUID, todo_id: UUID
) -> bool:
    await bind_org(session, org_id)
    stmt = (
        delete(Todo)
        .where(Todo.org_id == org_id, Todo.user_id == user_id, Todo.id == todo_id)
        .returning(Todo.id)
    )
    return (await session.execute(stmt)).first() is not None


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[Todo]:
    await bind_org(session, org_id)
    rows = await session.execute(
        select(Todo).where(Todo.org_id == org_id).order_by(Todo.created_at)
    )
    return list(rows.scalars())


async def in_period(
    session: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    start: datetime,
    end: datetime,
) -> list[Todo]:
    """Lines ticked in [start, end), and the still open ones written before ``end``."""
    await bind_org(session, org_id)
    rows = await session.execute(
        select(Todo).where(
            Todo.org_id == org_id,
            Todo.user_id == user_id,
            or_(
                and_(Todo.done_at >= start, Todo.done_at < end),
                and_(Todo.done_at.is_(None), Todo.created_at < end),
            ),
        )
    )
    return list(rows.scalars())
