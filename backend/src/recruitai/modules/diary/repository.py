"""All SQL of the diary. Every query filters ``org_id`` (and ``user_id``) and binds the org first:
both tables are under row-level security (ADR 0055). ``automatic_people`` is the one exception."""

from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org, rows_affected
from recruitai.modules.diary.models import DiaryPage, DiaryPrefs


async def get(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> DiaryPage | None:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DiaryPage)
        .where(
            DiaryPage.org_id == org_id,
            DiaryPage.user_id == user_id,
            DiaryPage.id == page_id,
        )
        .execution_options(populate_existing=True)
    )
    return rows.scalar_one_or_none()


async def find(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, period: str, starts_on: date
) -> DiaryPage | None:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DiaryPage)
        .where(
            DiaryPage.org_id == org_id,
            DiaryPage.user_id == user_id,
            DiaryPage.period == period,
            DiaryPage.starts_on == starts_on,
        )
        .execution_options(populate_existing=True)
    )
    return rows.scalar_one_or_none()


async def lock(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, period: str, starts_on: date
) -> None:
    """Held until commit: two requests for one page cannot both start a job."""
    key = func.hashtextextended(f"diary:{org_id}:{user_id}:{period}:{starts_on}", 0)
    await db.execute(select(func.pg_advisory_xact_lock(key)))


async def add(db: AsyncSession, row: DiaryPage) -> None:
    await bind_org(db, row.org_id)
    db.add(row)
    await db.flush()


async def listed(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, before: date | None, limit: int
) -> list[DiaryPage]:
    """Newest first."""
    await bind_org(db, org_id)
    stmt = select(DiaryPage).where(
        DiaryPage.org_id == org_id, DiaryPage.user_id == user_id
    )
    if before is not None:
        stmt = stmt.where(DiaryPage.starts_on < before)
    stmt = stmt.order_by(DiaryPage.starts_on.desc(), DiaryPage.id.desc()).limit(limit)
    return list((await db.execute(stmt)).scalars())


async def overlapping(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    period: str,
    first: date,
    last: date,
) -> list[DiaryPage]:
    """The stored page of this very period; for a month also the day and week pages that share a
    day with it."""
    own = and_(DiaryPage.period == period, DiaryPage.starts_on == first)
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DiaryPage)
        .where(
            DiaryPage.org_id == org_id,
            DiaryPage.user_id == user_id,
            or_(own, DiaryPage.period != "month") if period == "month" else own,
            DiaryPage.starts_on <= last,
            DiaryPage.ends_on >= first,
        )
        .order_by(DiaryPage.starts_on)
    )
    return list(rows.scalars())


async def finish(
    db: AsyncSession,
    *,
    org_id: UUID,
    page_id: UUID,
    task_run_id: UUID,
    values: dict[str, Any],
) -> bool:
    """Write the job's result, only if the page still waits for this very job: a page deleted or
    asked again meanwhile is left as it is."""
    await bind_org(db, org_id)
    result = await db.execute(
        update(DiaryPage)
        .where(
            DiaryPage.org_id == org_id,
            DiaryPage.id == page_id,
            DiaryPage.status == "writing",
            DiaryPage.task_run_id == task_run_id,
        )
        .values(**values)
    )
    return rows_affected(result) == 1


async def remove(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> bool:
    await bind_org(db, org_id)
    result = await db.execute(
        delete(DiaryPage).where(
            DiaryPage.org_id == org_id,
            DiaryPage.user_id == user_id,
            DiaryPage.id == page_id,
        )
    )
    return rows_affected(result) == 1


async def prefs(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> DiaryPrefs | None:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DiaryPrefs)
        .where(DiaryPrefs.org_id == org_id, DiaryPrefs.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    return rows.scalar_one_or_none()


async def save_prefs(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, values: dict[str, Any]
) -> None:
    await bind_org(db, org_id)
    await db.execute(
        insert(DiaryPrefs)
        .values(org_id=org_id, user_id=user_id, **values)
        .on_conflict_do_update(index_elements=["org_id", "user_id"], set_=values)
    )


async def claim_tick(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, day: date
) -> bool:
    """True for the one worker that takes this person's tick of ``day``."""
    await bind_org(db, org_id)
    result = await db.execute(
        update(DiaryPrefs)
        .where(
            DiaryPrefs.org_id == org_id,
            DiaryPrefs.user_id == user_id,
            DiaryPrefs.automatic,
            or_(DiaryPrefs.ticked_on.is_(None), DiaryPrefs.ticked_on < day),
        )
        .values(ticked_on=day)
    )
    return rows_affected(result) == 1


async def automatic_people(db: AsyncSession) -> list[tuple[UUID, UUID]]:
    """(org, person) with automatic pages on, across every org: the caller lifts row-level
    security for this one read (the privacy tick)."""
    rows = await db.execute(
        select(DiaryPrefs.org_id, DiaryPrefs.user_id).where(DiaryPrefs.automatic)
    )
    return [(o, u) for o, u in rows]


async def all_pages(db: AsyncSession, *, org_id: UUID) -> list[DiaryPage]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DiaryPage)
        .where(DiaryPage.org_id == org_id)
        .order_by(DiaryPage.starts_on)
    )
    return list(rows.scalars())


async def all_prefs(db: AsyncSession, *, org_id: UUID) -> list[DiaryPrefs]:
    await bind_org(db, org_id)
    rows = await db.execute(select(DiaryPrefs).where(DiaryPrefs.org_id == org_id))
    return list(rows.scalars())
