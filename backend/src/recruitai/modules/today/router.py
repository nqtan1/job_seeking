"""HTTP only: ``GET /api/v1/today``, the Today brief."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.db import get_db
from recruitai.core.errors import Unauthorized, problem_responses
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.today import service
from recruitai.modules.today.service import TodayOut

router = APIRouter(prefix="/api/v1", tags=["today"])


@router.get(
    "/today", response_model=TodayOut, responses=problem_responses(Unauthorized)
)
async def get_today(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> TodayOut:
    """Your day in one view: the reviews that wait for you (soonest expiry first), the works and
    flows running now, the results that came in this week, and your next calendar blocks. Each
    line has a `link` (`route` + `ids`) that opens exactly its work, review, result or block."""
    return await service.brief(
        db, settings, org_id=ctx.org_id, user_id=ctx.user_id, role=ctx.role
    )
