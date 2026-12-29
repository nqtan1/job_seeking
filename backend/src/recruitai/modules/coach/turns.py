"""One turn at a time in the Assistant conversation (ADR 0090): it is answered on the web and on
Telegram, and a reply that does not see the other one would talk past it. Other chats are not held.

Stop: the web names each turn it starts, and ``busy_until`` carries the stop to whichever instance
runs it: ``stop`` writes a date long past (so the chat is free) that says which turn. A held turn
says which in the microseconds of its date, so a stop never takes another turn's hold. A turn with
no name (Telegram) cannot be stopped."""

import asyncio
import time
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org, rows_affected
from recruitai.core.errors import Conflict
from recruitai.modules.coach.models import Conversation, Message
from recruitai.modules.coach.schemas import ProposalMeta


class ChatBusy(Conflict):
    code = "chat_busy"
    default_detail = "The Assistant is still answering here. Try again in a moment."


class TurnStopped(Conflict):
    code = "turn_stopped"
    default_detail = "This answer was stopped."


POLL_S = 1.0  # how soon a running turn notices a stop


@dataclass
class Hold:
    """One turn's place in its conversation, and what to take back if it is stopped."""

    org_id: UUID
    conversation_id: UUID
    turn: UUID | None = None  # the web's name for it: only that can be stopped
    until: datetime | None = None  # held until then (the Assistant only)
    sealed: bool = False  # being stored, or stored: too late to stop
    cards: list[ProposalMeta] = field(default_factory=list)
    made: list[UUID] = field(default_factory=list)


def _mine(org_id: UUID, conversation_id: UUID) -> tuple[Any, Any]:
    return (Conversation.id == conversation_id, Conversation.org_id == org_id)


def _name(turn: UUID) -> int:
    return turn.int % 1_000_000


def _stopped(turn: UUID) -> datetime:
    """What ``busy_until`` says once ``turn`` is stopped: a date before 2004, so nobody holds."""
    return datetime(2000, 1, 1, tzinfo=UTC) + timedelta(microseconds=turn.int % 10**14)


async def claim(
    db: AsyncSession,
    *,
    org_id: UUID,
    conversation_id: UUID,
    for_s: float,
    turn: UUID | None = None,
) -> Hold:
    """Start a turn. The Assistant's conversation is held, committed, until ``release`` or for
    ``for_s`` (a worker that died lets go by itself): ``ChatBusy`` while another turn is answered,
    ``TurnStopped`` if its stop came first."""
    hold = Hold(org_id, conversation_id, turn)
    mine = _mine(org_id, conversation_id)
    row = (
        await db.execute(
            select(Conversation.kind, Conversation.busy_until).where(*mine)
        )
    ).first()
    if row is not None and turn and row.busy_until == _stopped(turn):
        raise TurnStopped()
    if row is None or row.kind != "assistant":
        return hold
    now = datetime.now(UTC)
    until = now + timedelta(seconds=for_s)
    free = Conversation.busy_until <= now
    if turn:
        until = until.replace(microsecond=_name(turn))
        free = and_(free, Conversation.busy_until != _stopped(turn))
    done = await db.execute(
        update(Conversation)
        .where(*mine, or_(Conversation.busy_until.is_(None), free))
        .values(busy_until=until)
        .execution_options(synchronize_session=False)
    )
    if not rows_affected(done):
        await db.rollback()
        raise ChatBusy()
    await db.commit()
    hold.until = until
    return hold


async def check(db: AsyncSession, hold: Hold, *, lock: bool = False) -> None:
    """``TurnStopped`` once the person stopped it. ``lock``: before storing, until the commit, so
    a stop either comes first (nothing is stored) or waits and finds the stored turn."""
    if hold.turn is None:
        return
    query = select(Conversation.busy_until).where(
        *_mine(hold.org_id, hold.conversation_id)
    )
    if lock:
        query = query.with_for_update(key_share=True)
    value = await db.scalar(query)
    if hold.sealed:  # also when that happened while we were reading
        return
    # a held turn loses its hold only by its own stop (the next turn may have claimed since)
    if value == _stopped(hold.turn) or (hold.until and value != hold.until):
        raise TurnStopped()
    hold.sealed = lock


async def watched[T](
    events: AsyncGenerator[T], db: AsyncSession, hold: Hold
) -> AsyncGenerator[T]:
    """``events``, cancelled (a model call with them) as soon as the turn is stopped. It looks
    through a session of its own: the turn's is in use."""
    pending: asyncio.Future[T] | None = None
    due = time.monotonic() + POLL_S
    async with aclosing(events):
        try:
            while True:
                pending = asyncio.ensure_future(anext(events))
                while True:
                    done, _ = await asyncio.wait({pending}, timeout=POLL_S)
                    if hold.turn and time.monotonic() >= due:
                        async with AsyncSession(db.bind) as other:
                            await check(other, hold)
                        due = time.monotonic() + POLL_S
                    if done:
                        break
                try:
                    event = pending.result()
                except StopAsyncIteration:
                    return
                yield event
        finally:
            if pending is not None and not pending.done():
                pending.cancel()
                await asyncio.wait({pending})


async def stop(
    db: AsyncSession,
    *,
    org_id: UUID,
    conversation_id: UUID,
    turn: UUID,
    after: UUID | None,
) -> bool:
    """Stop that turn, running or not yet started, committed. True: a turn had been stored already
    (``after``: the last message the person had seen; a newer one of theirs, or that one replaced)."""
    row = _mine(org_id, conversation_id)
    held = await db.scalar(  # waits for a turn that is being stored
        select(Conversation.busy_until).where(*row).with_for_update(key_share=True)
    )
    if held is None or held <= datetime.now(UTC) or held.microsecond == _name(turn):
        await db.execute(
            update(Conversation)
            .where(*row)
            .values(busy_until=_stopped(turn))
            .execution_options(synchronize_session=False)
        )
    await db.commit()
    await bind_org(db, org_id)
    mine = (Message.org_id == org_id, Message.conversation_id == conversation_id)
    theirs = select(Message.id).where(*mine, Message.role == "user")
    if after is not None:
        seen = await db.scalar(
            select(Message.created_at).where(*mine, Message.id == after)
        )
        if seen is None:
            return True  # regenerated meanwhile
        theirs = theirs.where(Message.created_at > seen)
    return await db.scalar(theirs.limit(1)) is not None


async def release(db: AsyncSession, hold: Hold) -> None:
    """Let go of our own hold only (a turn that outlived its time must not free the next one's)."""
    if hold.until is None:
        return
    await (
        db.rollback()
    )  # a failed turn left its transaction open; a finished one committed
    await db.execute(
        update(Conversation)
        .where(
            *_mine(hold.org_id, hold.conversation_id),
            Conversation.busy_until == hold.until,
        )
        .values(busy_until=None)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
