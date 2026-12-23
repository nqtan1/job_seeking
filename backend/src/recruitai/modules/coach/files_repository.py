"""All SQL for the files of a chat (ADR 0073). Every query filters by org_id and, but for the
export, the daily count and the sweep, by conversation: no query crosses from one chat to another.
Each binds the org first: the table is under row-level security (ADR 0055)."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.coach.models import ChatFile, Conversation


async def lock_conversation(
    session: AsyncSession, *, org_id: UUID, conversation_id: UUID
) -> bool:
    """Until the caller's commit: an upload and the deletion of its chat wait for each other.
    False: no such chat."""
    found = await session.scalar(
        select(Conversation.id)
        .where(Conversation.org_id == org_id, Conversation.id == conversation_id)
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


async def of_conversation(
    session: AsyncSession, *, org_id: UUID, conversation_id: UUID
) -> list[ChatFile]:
    """Oldest first, the ones not sent yet included."""
    await bind_org(session, org_id)
    rows = await session.execute(
        select(ChatFile)
        .where(ChatFile.org_id == org_id, ChatFile.conversation_id == conversation_id)
        .order_by(ChatFile.created_at, ChatFile.id)
        .execution_options(populate_existing=True)  # ``attach`` writes past the session
    )
    return list(rows.scalars())


async def get(
    session: AsyncSession, *, org_id: UUID, conversation_id: UUID, file_id: UUID
) -> ChatFile | None:
    await bind_org(session, org_id)
    return await session.scalar(
        select(ChatFile).where(
            ChatFile.org_id == org_id,
            ChatFile.conversation_id == conversation_id,
            ChatFile.id == file_id,
        )
    )


async def attach(
    session: AsyncSession,
    *,
    org_id: UUID,
    conversation_id: UUID,
    file_ids: list[UUID],
    message_id: UUID,
) -> None:
    """The files go with this message. One already sent with another message stays there."""
    await bind_org(session, org_id)
    await session.execute(
        update(ChatFile)
        .where(
            ChatFile.org_id == org_id,
            ChatFile.conversation_id == conversation_id,
            ChatFile.id.in_(file_ids),
            ChatFile.message_id.is_(None),
        )
        .values(message_id=message_id)
        .execution_options(synchronize_session=False)
    )


async def remove(
    session: AsyncSession, *, org_id: UUID, conversation_id: UUID, file_id: UUID
) -> None:
    await bind_org(session, org_id)
    await session.execute(
        delete(ChatFile).where(
            ChatFile.org_id == org_id,
            ChatFile.conversation_id == conversation_id,
            ChatFile.id == file_id,
        )
    )


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[ChatFile]:
    await bind_org(session, org_id)
    rows = await session.execute(
        select(ChatFile)
        .where(ChatFile.org_id == org_id)
        .order_by(ChatFile.conversation_id, ChatFile.created_at)
    )
    return list(rows.scalars())


async def unsent_before(
    session: AsyncSession, *, cutoff: datetime, limit: int
) -> list[ChatFile]:
    """Across every org (the sweep only, which bypasses row-level security)."""
    rows = await session.execute(
        select(ChatFile)
        .where(ChatFile.message_id.is_(None), ChatFile.created_at < cutoff)
        .order_by(ChatFile.created_at)
        .limit(limit)
        .with_for_update(skip_locked=True)
    )
    return list(rows.scalars())
