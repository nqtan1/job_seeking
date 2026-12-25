"""What a person thought of an answer (ADR 0086): kept without the answer's text, given back to
their own next prompts, and counted for the admins. Row-level security: every query binds the org."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.core.errors import NotFound
from recruitai.core.ids import new_id
from recruitai.core.tools import one_line, visible
from recruitai.modules.coach.models import AnswerRating, Message
from recruitai.modules.coach.schemas import RatingIn, RatingOut

RECENT = timedelta(days=30)
TAUGHT = 5  # ratings a prompt is told about
_SAID = {
    "wrong": "an answer was wrong: check the facts it rests on",
    "too_long": "an answer was too long: be shorter",
    "missed": "an answer missed the question: answer exactly what is asked",
    "bad_source": "an answer rested on a poor source: prefer official and primary ones",
    "other": "an answer did not help",
}


async def rate(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, message_id: UUID, body: RatingIn
) -> None:
    """One rating per person and answer; ``rating`` null takes it back. 404 for anything that is
    not an answer of this org."""
    await bind_org(db, org_id)
    message = await db.scalar(
        select(Message).where(
            Message.id == message_id,
            Message.org_id == org_id,
            Message.role == "assistant",
        )
    )
    meta = (message.meta or {}) if message else {}
    if message is None or not meta.get("model") or meta.get("inbox"):
        raise NotFound("Answer not found.")
    if body.rating is None:
        await db.execute(
            delete(AnswerRating).where(
                AnswerRating.org_id == org_id,
                AnswerRating.user_id == user_id,
                AnswerRating.message_id == message_id,
            )
        )
    else:
        bad = body.rating < 0
        said = {
            "rating": body.rating,
            "reason": body.reason if bad else None,
            "note": (one_line(visible(body.note or "")) or None) if bad else None,
        }
        row = insert(AnswerRating).values(
            id=new_id(), org_id=org_id, user_id=user_id, message_id=message_id,
            conversation_id=message.conversation_id, model=str(meta["model"])[:100],
            prompt_version=str(meta.get("prompt_version", ""))[:64], **said,
        )  # fmt: skip
        await db.execute(
            row.on_conflict_do_update(
                index_elements=["message_id", "user_id"], set_=said
            )
        )
    await db.commit()


async def of_messages(
    db: AsyncSession, *, org_id: UUID, user_id: UUID | None, conversation_id: UUID
) -> dict[UUID, RatingOut]:
    await bind_org(db, org_id)
    rows = await db.scalars(
        select(AnswerRating).where(
            AnswerRating.org_id == org_id,
            AnswerRating.user_id == user_id,
            AnswerRating.conversation_id == conversation_id,
            AnswerRating.message_id.is_not(None),
        )
    )
    return {
        r.message_id: RatingOut.model_validate(r, from_attributes=True)
        for r in rows
        if r.message_id
    }


async def lessons(db: AsyncSession, *, org_id: UUID) -> list[str]:
    """What the last answers got wrong for this person, newest first, each said once."""
    await bind_org(db, org_id)
    rows = await db.scalars(
        select(AnswerRating)
        .where(
            AnswerRating.org_id == org_id,
            AnswerRating.rating == -1,
            AnswerRating.created_at >= datetime.now(UTC) - RECENT,
        )
        .order_by(AnswerRating.created_at.desc())
        .limit(TAUGHT)
    )
    said = [r.note or _SAID.get(r.reason or "", "") for r in rows]
    return list(dict.fromkeys(filter(None, said)))


async def all_for_org(db: AsyncSession, *, org_id: UUID) -> list[AnswerRating]:
    await bind_org(db, org_id)
    rows = await db.scalars(
        select(AnswerRating)
        .where(AnswerRating.org_id == org_id)
        .order_by(AnswerRating.created_at)
    )
    return list(rows)


async def counts(db: AsyncSession) -> list[dict[str, Any]]:
    """Of every org, 30 days, for the admins: numbers only. The caller lifts row-level security
    (``privacy.service.answer_ratings``)."""
    of = (AnswerRating.prompt_version, AnswerRating.model)
    reasons = {
        name: func.count().filter(AnswerRating.reason == name).label(name)
        for name in _SAID
    }
    rows = await db.execute(
        select(
            *of,
            func.count().filter(AnswerRating.rating == 1).label("up"),
            func.count().filter(AnswerRating.rating == -1).label("down"),
            *reasons.values(),
        )
        .where(AnswerRating.created_at >= datetime.now(UTC) - RECENT)
        .group_by(*of)
        .order_by(func.max(AnswerRating.created_at).desc())
    )
    return [dict(r) for r in rows.mappings()]
