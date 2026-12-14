"""HTTP only: /api/v1/results, the results library (ADR 0046). Off = 404."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.db import get_db
from recruitai.core.errors import NotFound, Unauthorized, problem_responses
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.results import service
from recruitai.modules.results.service import (
    MAX_PAGE,
    FeedbackIn,
    Folder,
    Kind,
    ResultItem,
)


def require_enabled(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    """Off means the feature does not exist: a plain 404."""
    if not settings.results_enabled:
        raise NotFound("Not found.")


router = APIRouter(
    prefix="/api/v1/results", tags=["results"], dependencies=[Depends(require_enabled)]
)
Ctx = Annotated[OrgContext, Depends(get_org_context)]
Db = Annotated[AsyncSession, Depends(get_db)]
Conf = Annotated[Settings, Depends(get_settings)]


@router.get(
    "/folders",
    response_model=list[Folder],
    responses=problem_responses(Unauthorized, NotFound),
)
async def list_folders(ctx: Ctx, db: Db, settings: Conf) -> list[Folder]:
    """Automatic folders with their counts; flow results have one subfolder per flow."""
    return await service.folders(db, settings, org_id=ctx.org_id)


@router.get(
    "",
    response_model=list[ResultItem],
    responses=problem_responses(Unauthorized, NotFound),
)
async def list_results(
    ctx: Ctx,
    db: Db,
    settings: Conf,
    folder: Kind | Literal["all"] = "all",
    flow_id: UUID | None = None,
    before: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE)] = 20,
    q: Annotated[str, Query(max_length=100)] = "",
) -> list[ResultItem]:
    """Items of one folder, newest first, paged by ``before`` (the last item's created_at);
    ``all`` = the newest few of every source, not paged. ``q``: only titles containing it
    (case-insensitive)."""
    return await service.items(
        db,
        settings,
        org_id=ctx.org_id,
        folder=None if folder == "all" else folder,
        flow_id=flow_id,
        before=before,
        limit=limit,
        q=q.strip(),
    )


@router.put(
    "/{run_id}/feedback",
    status_code=204,
    responses=problem_responses(Unauthorized, NotFound),
)
async def put_feedback(
    run_id: UUID, data: FeedbackIn, ctx: Ctx, db: Db, settings: Conf
) -> None:
    """Rate a flow run's result (ADR 0052); both null clears. The flow's AI steps read the
    last rated notes on their next run."""
    await service.set_feedback(
        db, settings, org_id=ctx.org_id, run_id=run_id, data=data
    )
