"""The diary (ADR 0077). Contract stubs: the backend card replaces the bodies, not the signatures."""

from datetime import date
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.modules.diary import schemas as s


async def preview(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, period: s.Period, timezone: str
) -> s.DiaryPreview:
    raise NotImplementedError


async def list_pages(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, before: date | None, limit: int
) -> s.DiaryPageList:
    raise NotImplementedError


async def get_page(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> s.DiaryPageOut:
    raise NotImplementedError


async def request_write(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, body: s.DiaryWrite
) -> UUID:
    raise NotImplementedError


async def edit_page(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    page_id: UUID,
    changes: s.DiaryPagePatch,
) -> s.DiaryPageOut:
    raise NotImplementedError


async def delete_page(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> None:
    raise NotImplementedError


async def get_settings(
    db: AsyncSession, *, org_id: UUID, user_id: UUID
) -> s.DiarySettings:
    raise NotImplementedError


async def save_settings(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, wanted: s.DiarySettings
) -> s.DiarySettings:
    raise NotImplementedError
