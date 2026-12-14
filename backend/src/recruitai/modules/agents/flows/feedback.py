"""What the person thought of a run's result (ADR 0052), and the ``lessons`` reader that gives
their last rated notes on a flow to that flow's next AI steps. No FastAPI imports."""

from datetime import UTC, datetime
from typing import Any, Literal, cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.tools import Call, one_line, register_reader, visible
from recruitai.modules.agents.flows.repository import feedback as repo

Rating = Literal[-1, 1]  # thumbs down / up; the column's check constraint
NOTE_MAX = 500
LESSONS = 5
LESSON_CHARS = 200


async def record(
    db: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    rating: int | None,
    note: str | None,
) -> bool:
    """In the caller's transaction. False when the org has no such run. Both None clears."""
    note = visible(note or "").strip() or None
    found = await repo.set_feedback(
        db,
        org_id=org_id,
        run_id=run_id,
        rating=rating,
        note=note,
        rated_at=None if rating is None and note is None else datetime.now(UTC),
    )
    return found


async def set_feedback(
    db: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    rating: int | None,
    note: str | None,
) -> bool:
    """``record``, committed."""
    found = await record(db, org_id=org_id, run_id=run_id, rating=rating, note=note)
    await db.commit()
    return found


async def for_runs(
    db: AsyncSession, *, org_id: UUID, run_ids: list[UUID]
) -> dict[UUID, tuple[Rating | None, str | None]]:
    rows = await repo.for_runs(db, org_id=org_id, run_ids=run_ids)
    return {i: (cast(Rating | None, r), note) for i, r, note in rows}


async def _lessons(call: Call) -> dict[str, Any] | None:
    flow_id = call.get("flow_id")
    if not flow_id:
        return None
    rows = await repo.latest_notes(
        call.db, org_id=call.org_id, flow_id=UUID(flow_id), limit=LESSONS
    )
    lessons = [
        {"rating": rating, "note": one_line(note)[:LESSON_CHARS]}
        for rating, note in rows
    ]
    return {"lessons": lessons} if lessons else None


register_reader("lessons", _lessons)
