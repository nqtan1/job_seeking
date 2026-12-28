"""All SQL for the files of a chat (ADR 0073) or a work (ADR 0079). Every query filters by org_id and,
but for the export, the daily count and the sweep, by ``Home``: no query crosses from one chat to
another. Each binds the org first: the table is under row-level security (ADR 0055)."""

import hashlib
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.coach.models import ChatFile


@dataclass(frozen=True)
class Home:
    """The one chat or work a file belongs to."""

    org_id: UUID
    id: UUID
    kind: Literal["chat", "work"] = "chat"

    @property
    def owner(self) -> Any:
        return ChatFile.conversation_id if self.kind == "chat" else ChatFile.work_id

    @property
    def message(self) -> Any:
        return ChatFile.message_id if self.kind == "chat" else ChatFile.work_message_id


async def lock_home(session: AsyncSession, home: Home) -> bool:
    """Until the caller's commit: an upload and the deletion of its chat wait for each other.
    False: no such chat (or work)."""
    await bind_org(session, home.org_id)  # ``works`` is under row-level security too
    (key,) = home.owner.property.columns[0].foreign_keys  # conversations.id or works.id
    row = key.column.table.c
    found = await session.scalar(
        select(row.id)
        .where(row.org_id == home.org_id, row.id == home.id)
        .with_for_update()
    )
    return found is not None


async def count_since(session: AsyncSession, *, org_id: UUID, since: datetime) -> int:
    """After a per-org lock (released at commit): two uploads cannot both take the last slot."""
    await bind_org(session, org_id)
    await session.execute(
        select(
            func.pg_advisory_xact_lock(func.hashtextextended(f"chatfiles:{org_id}", 0))
        )
    )
    return (
        await session.execute(
            select(func.count())
            .select_from(ChatFile)
            .where(ChatFile.org_id == org_id, ChatFile.created_at >= since)
        )
    ).scalar_one()


async def add(session: AsyncSession, file: ChatFile) -> ChatFile:
    await bind_org(session, file.org_id)
    session.add(file)
    await session.flush()
    await session.refresh(file)  # server-side created_at
    return file


async def of_home(session: AsyncSession, home: Home) -> list[ChatFile]:
    """Oldest first, the ones not sent yet included."""
    await bind_org(session, home.org_id)
    rows = await session.execute(
        select(ChatFile)
        .where(ChatFile.org_id == home.org_id, home.owner == home.id)
        .order_by(ChatFile.created_at, ChatFile.id)
        .execution_options(populate_existing=True)  # ``attach`` writes past the session
    )
    return list(rows.scalars())


async def by_ids(
    session: AsyncSession, *, org_id: UUID, ids: list[UUID]
) -> list[ChatFile]:
    """The org's files with these ids, oldest first."""
    await bind_org(session, org_id)
    rows = await session.scalars(
        select(ChatFile)
        .where(ChatFile.org_id == org_id, ChatFile.id.in_(ids))
        .order_by(ChatFile.created_at, ChatFile.id)
    )
    return list(rows)


async def get(session: AsyncSession, home: Home, file_id: UUID) -> ChatFile | None:
    await bind_org(session, home.org_id)
    return await session.scalar(
        select(ChatFile).where(
            ChatFile.org_id == home.org_id,
            home.owner == home.id,
            ChatFile.id == file_id,
        )
    )


async def attach(
    session: AsyncSession, home: Home, *, file_ids: list[UUID], message_id: UUID
) -> None:
    """The files go with this message. One already sent with another message stays there."""
    await bind_org(session, home.org_id)
    await session.execute(
        update(ChatFile)
        .where(
            ChatFile.org_id == home.org_id,
            home.owner == home.id,
            ChatFile.id.in_(file_ids),
            home.message.is_(None),
        )
        .values({home.message: message_id})
        .execution_options(synchronize_session=False)
    )


async def remove(session: AsyncSession, home: Home, file_id: UUID) -> None:
    await bind_org(session, home.org_id)
    await session.execute(
        delete(ChatFile).where(
            ChatFile.org_id == home.org_id,
            home.owner == home.id,
            ChatFile.id == file_id,
        )
    )


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[ChatFile]:
    await bind_org(session, org_id)
    rows = await session.execute(
        select(ChatFile)
        .where(ChatFile.org_id == org_id)
        .order_by(ChatFile.conversation_id, ChatFile.work_id, ChatFile.created_at)
    )
    return list(rows.scalars())


async def unsent_before(
    session: AsyncSession, *, cutoff: datetime, limit: int
) -> list[ChatFile]:
    """Across every org (the sweep only, which bypasses row-level security)."""
    rows = await session.execute(
        select(ChatFile)
        .where(
            ChatFile.message_id.is_(None),
            ChatFile.work_message_id.is_(None),
            ChatFile.created_at < cutoff,
        )
        .order_by(ChatFile.created_at)
        .limit(limit)
        .with_for_update(skip_locked=True)
    )
    return list(rows.scalars())


async def by_id(
    session: AsyncSession, *, org_id: UUID, file_id: UUID
) -> ChatFile | None:
    """For the worker, which was given the id of a file the agent made."""
    await bind_org(session, org_id)
    return await session.scalar(
        select(ChatFile).where(ChatFile.org_id == org_id, ChatFile.id == file_id)
    )


async def replace_content(
    session: AsyncSession, *, org_id: UUID, file_id: UUID, data: bytes, pages: int
) -> bool:
    """The same file with other bytes; False when it is gone."""
    await bind_org(session, org_id)
    changed = await session.execute(
        update(ChatFile)
        .where(ChatFile.org_id == org_id, ChatFile.id == file_id)
        .values(size=len(data), sha256=hashlib.sha256(data).hexdigest(), pages=pages)
        .returning(ChatFile.id)
        .execution_options(synchronize_session=False)
    )
    return changed.scalar_one_or_none() is not None
