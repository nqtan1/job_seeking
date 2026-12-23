"""All SQL for the cvreview module. Every query filters by org_id."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import delete as sa_delete
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.tasks import TaskRun
from recruitai.modules.cvreview.models import CvReview
from recruitai.modules.cvreview.schemas import SCHEMA_VERSION, ReviewData


async def add(
    session: AsyncSession,
    *,
    org_id: UUID,
    document_id: UUID | None,
    parent_id: UUID | None,
    track: str,
    level: str,
    name: str | None = None,
    score: int,
    data: ReviewData,
    model: str,
    prompt_version: str,
) -> CvReview:
    row = CvReview(
        org_id=org_id,
        document_id=document_id,
        parent_id=parent_id,
        name=name,
        track=track,
        level=level,
        score=score,
        data=data.model_dump(mode="json"),
        schema_version=SCHEMA_VERSION,
        model=model,
        prompt_version=prompt_version,
    )
    session.add(row)
    await session.flush()
    await session.refresh(row)  # server-side created_at
    return row


async def name_taken(session: AsyncSession, *, org_id: UUID, name: str) -> bool:
    """Whether the org already has a review with this name (case and spaces aside)."""
    found = await session.execute(
        select(CvReview.id)
        .where(CvReview.org_id == org_id, func.lower(CvReview.name) == name.lower())
        .limit(1)
    )
    return found.first() is not None


async def get(
    session: AsyncSession, *, org_id: UUID, review_id: UUID
) -> CvReview | None:
    return (
        await session.execute(
            select(CvReview).where(CvReview.org_id == org_id, CvReview.id == review_id)
        )
    ).scalar_one_or_none()


async def list_for_org(
    session: AsyncSession, *, org_id: UUID, limit: int, offset: int
) -> list[CvReview]:
    rows = await session.execute(
        select(CvReview)
        .where(CvReview.org_id == org_id)
        .order_by(CvReview.created_at.desc(), CvReview.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(rows.scalars())


async def delete(session: AsyncSession, *, org_id: UUID, review_id: UUID) -> bool:
    stmt = sa_delete(CvReview).where(
        CvReview.org_id == org_id, CvReview.id == review_id
    )
    return (await session.execute(stmt.returning(CvReview.id))).first() is not None


async def count_for_org(session: AsyncSession, *, org_id: UUID) -> int:
    """Stored reviews plus queued ones, after taking a per-org lock (released at commit): two
    simultaneous requests cannot both see room for the last slot."""
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(f"cvr:{org_id}", 0)))
    )
    stored = select(func.count()).select_from(CvReview).where(CvReview.org_id == org_id)
    queued = (
        select(func.count())
        .select_from(TaskRun)
        .where(
            TaskRun.org_id == org_id,
            TaskRun.kind == "cvreview.evaluate",
            TaskRun.status == "queued",
        )
    )
    return (
        await session.execute(
            select(stored.scalar_subquery() + queued.scalar_subquery())
        )
    ).scalar_one()


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[CvReview]:
    rows = await session.execute(
        select(CvReview).where(CvReview.org_id == org_id).order_by(CvReview.created_at)
    )
    return list(rows.scalars())


async def summaries(
    session: AsyncSession, *, org_id: UUID, before: datetime | None, limit: int
) -> list[tuple[UUID, str, str, int, datetime]]:
    """(id, track, level, score, created at), newest first; the CV text is never read."""
    stmt = select(
        CvReview.id, CvReview.track, CvReview.level, CvReview.score, CvReview.created_at
    ).where(CvReview.org_id == org_id)
    if before is not None:
        stmt = stmt.where(CvReview.created_at < before)
    stmt = stmt.order_by(CvReview.created_at.desc(), CvReview.id.desc()).limit(limit)
    return list((await session.execute(stmt)).all())


async def count(session: AsyncSession, *, org_id: UUID) -> int:
    stmt = select(func.count()).select_from(CvReview).where(CvReview.org_id == org_id)
    return (await session.execute(stmt)).scalar_one()


async def created_between(
    session: AsyncSession, *, org_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, str, str | None, datetime]]:
    """(id, title, detail, at) of the rows made in [start, end): the diary's facts."""
    stmt = select(
        CvReview.id,
        func.coalesce(CvReview.name, CvReview.track),
        func.concat(CvReview.score, "/100"),
        CvReview.created_at,
    ).where(
        CvReview.org_id == org_id,
        CvReview.created_at >= start,
        CvReview.created_at < end,
    )
    return [(i, t, d, a) for i, t, d, a in await session.execute(stmt)]
