"""One turn at a time in the Assistant conversation (ADR 0090): it is answered on the web and on
Telegram, and a reply that does not see the other one would talk past it. Other chats are not held."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import rows_affected
from recruitai.core.errors import Conflict
from recruitai.modules.coach.models import Conversation


class ChatBusy(Conflict):
    code = "chat_busy"
    default_detail = "The Assistant is still answering here. Try again in a moment."


async def claim(
    db: AsyncSession, *, org_id: UUID, conversation_id: UUID, for_s: float
) -> datetime | None:
    """Hold the conversation, committed, until ``release`` or for ``for_s`` (a worker that died lets go
    by itself). None: not a conversation that is held. ``ChatBusy``: another turn is being answered."""
    mine = (Conversation.id == conversation_id, Conversation.org_id == org_id)
    kind = await db.scalar(select(Conversation.kind).where(*mine))
    if kind != "assistant":
        return None
    now = datetime.now(UTC)
    until = now + timedelta(seconds=for_s)
    done = await db.execute(
        update(Conversation)
        .where(
            *mine,
            or_(Conversation.busy_until.is_(None), Conversation.busy_until <= now),
        )
        .values(busy_until=until)
        .execution_options(synchronize_session=False)
    )
    if not rows_affected(done):
        await db.rollback()
        raise ChatBusy()
    await db.commit()
    return until


async def release(
    db: AsyncSession, *, org_id: UUID, conversation_id: UUID, until: datetime | None
) -> None:
    """Let go of our own hold only (a turn that outlived its time must not free the next one's)."""
    if until is None:
        return
    await (
        db.rollback()
    )  # a failed turn left its transaction open; a finished one committed
    await db.execute(
        update(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.org_id == org_id,
            Conversation.busy_until == until,
        )
        .values(busy_until=None)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
