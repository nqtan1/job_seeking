"""HTTP only: ``/api/v1/diary``, pages written from what the person did (ADR 0077)."""

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import limit_ai
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.diary import service
from recruitai.modules.diary.schemas import (
    DiaryAccepted,
    DiaryPageList,
    DiaryPageOut,
    DiaryPagePatch,
    DiaryPreview,
    DiarySettings,
    DiaryWrite,
    Period,
    Timezone,
)


def require_enabled(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    if not settings.diary_enabled:
        raise NotFound("Not found.")


router = APIRouter(
    prefix="/api/v1/diary", tags=["diary"], dependencies=[Depends(require_enabled)]
)
Ctx = Annotated[OrgContext, Depends(get_org_context)]
Db = Annotated[AsyncSession, Depends(get_db)]


@router.get(
    "",
    response_model=DiaryPageList,
    responses=problem_responses(Unauthorized, NotFound),
)
async def list_diary_pages(
    ctx: Ctx,
    db: Db,
    before: date | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> DiaryPageList:
    """Your pages, newest first."""
    return await service.list_pages(
        db, org_id=ctx.org_id, user_id=ctx.user_id, before=before, limit=limit
    )


@router.get(
    "/now",
    response_model=DiaryPreview,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def preview_diary(
    ctx: Ctx, db: Db, timezone: Timezone, period: Period = "week"
) -> DiaryPreview:
    """What the current day, week or month holds so far. No AI, nothing stored."""
    return await service.preview(
        db, org_id=ctx.org_id, user_id=ctx.user_id, period=period, timezone=timezone
    )


@router.get(
    "/settings",
    response_model=DiarySettings,
    responses=problem_responses(Unauthorized, NotFound),
)
async def read_diary_settings(ctx: Ctx, db: Db) -> DiarySettings:
    return await service.get_settings(db, org_id=ctx.org_id, user_id=ctx.user_id)


@router.put(
    "/settings",
    response_model=DiarySettings,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def save_diary_settings(body: DiarySettings, ctx: Ctx, db: Db) -> DiarySettings:
    return await service.save_settings(
        db, org_id=ctx.org_id, user_id=ctx.user_id, wanted=body
    )


@router.post(
    "",
    status_code=202,
    response_model=DiaryAccepted,
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def write_diary_page(body: DiaryWrite, ctx: Ctx, db: Db) -> DiaryAccepted:
    """Write a page, or write it again. Poll the page while its status is ``writing``."""
    page_id = await service.request_write(
        db, org_id=ctx.org_id, user_id=ctx.user_id, body=body
    )
    return DiaryAccepted(page_id=page_id)


@router.get(
    "/{page_id}",
    response_model=DiaryPageOut,
    responses=problem_responses(Unauthorized, NotFound),
)
async def get_diary_page(page_id: UUID, ctx: Ctx, db: Db) -> DiaryPageOut:
    return await service.get_page(
        db, org_id=ctx.org_id, user_id=ctx.user_id, page_id=page_id
    )


@router.patch(
    "/{page_id}",
    response_model=DiaryPageOut,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def edit_diary_page(
    page_id: UUID, body: DiaryPagePatch, ctx: Ctx, db: Db
) -> DiaryPageOut:
    return await service.edit_page(
        db, org_id=ctx.org_id, user_id=ctx.user_id, page_id=page_id, changes=body
    )


@router.delete(
    "/{page_id}", status_code=204, responses=problem_responses(Unauthorized, NotFound)
)
async def delete_diary_page(page_id: UUID, ctx: Ctx, db: Db) -> Response:
    await service.delete_page(
        db, org_id=ctx.org_id, user_id=ctx.user_id, page_id=page_id
    )
    return Response(status_code=204)
