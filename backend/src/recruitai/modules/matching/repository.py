"""All SQL for the matching module. Every query filters by org_id."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.modules.matching.models import FitAnalysis
from recruitai.modules.matching.schemas import SCHEMA_VERSION, FitCheck


async def add(
    session: AsyncSession,
    *,
    org_id: UUID,
    candidate_id: UUID,
    job_id: UUID,
    company_type: str,
    check: FitCheck,
    model: str,
    prompt_version: str,
) -> FitAnalysis:
    row = FitAnalysis(
        org_id=org_id,
        candidate_id=candidate_id,
        job_id=job_id,
        company_type=company_type,
        score=check.fit_score,
        verdict=check.recommendation.value,
        data=check.model_dump(mode="json"),
        schema_version=SCHEMA_VERSION,
        model=model,
        prompt_version=prompt_version,
    )
    session.add(row)
    await session.flush()
    await session.refresh(row)  # server-side created_at
    return row


async def list_for_org(
    session: AsyncSession,
    *,
    org_id: UUID,
    job_id: UUID | None,
    limit: int,
    offset: int,
) -> list[FitAnalysis]:
    stmt = select(FitAnalysis).where(FitAnalysis.org_id == org_id)
    if job_id is not None:
        stmt = stmt.where(FitAnalysis.job_id == job_id)
    rows = await session.execute(
        stmt.order_by(FitAnalysis.created_at.desc(), FitAnalysis.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(rows.scalars())


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[FitAnalysis]:
    rows = await session.execute(
        select(FitAnalysis)
        .where(FitAnalysis.org_id == org_id)
        .order_by(FitAnalysis.created_at)
    )
    return list(rows.scalars())


async def summaries(
    session: AsyncSession, *, org_id: UUID, before: datetime | None, limit: int
) -> list[tuple[UUID, UUID, str, int, datetime]]:
    """(id, job id, verdict, score, created at), newest first: light columns only."""
    fa = FitAnalysis
    stmt = select(fa.id, fa.job_id, fa.verdict, fa.score, fa.created_at)
    stmt = stmt.where(fa.org_id == org_id)
    if before is not None:
        stmt = stmt.where(fa.created_at < before)
    stmt = stmt.order_by(fa.created_at.desc(), fa.id.desc()).limit(limit)
    return list((await session.execute(stmt)).all())


async def count(session: AsyncSession, *, org_id: UUID) -> int:
    stmt = select(func.count()).select_from(FitAnalysis)
    return (
        await session.execute(stmt.where(FitAnalysis.org_id == org_id))
    ).scalar_one()


async def created_between(
    session: AsyncSession, *, org_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, UUID, str, int, datetime]]:
    """(id, job id, verdict, score, at) of the analyses made in [start, end)."""
    stmt = select(
        FitAnalysis.id,
        FitAnalysis.job_id,
        FitAnalysis.verdict,
        FitAnalysis.score,
        FitAnalysis.created_at,
    ).where(
        FitAnalysis.org_id == org_id,
        FitAnalysis.created_at >= start,
        FitAnalysis.created_at < end,
    )
    return [(i, j, v, s, a) for i, j, v, s, a in await session.execute(stmt)]
