"""The person's checklist (ADR 0075). Ticking a line changes the checklist only, never the review or
the application it came from. No FastAPI imports."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.errors import NotFound, ValidationFailed
from recruitai.core.export import rows_as_dicts
from recruitai.modules.todos import repository as repo
from recruitai.modules.todos.models import Todo

MAX_OPEN = 100
# Long enough to hold the person's "today" in any time zone: the browser keeps its own day of it.
DONE_WINDOW = timedelta(days=1)


async def listed(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> list[Todo]:
    return await repo.listed(
        db, org_id=org_id, user_id=user_id, done_since=datetime.now(UTC) - DONE_WINDOW
    )


async def add(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    title: str,
    link: str | None,
    source: str | None,
) -> Todo:
    """A line already open from the same ``source`` is returned as it is, not added again."""
    rows = await repo.open_locked(db, org_id=org_id, user_id=user_id)
    same = next((r for r in rows if source and r.source == source), None)
    if same is not None:
        return same
    if len(rows) >= MAX_OPEN:
        raise ValidationFailed(
            f"Your list holds at most {MAX_OPEN} open lines: finish or remove one first.",
            code="todos_limit",
        )
    row = Todo(org_id=org_id, user_id=user_id, title=title, link=link, source=source)
    await repo.add(db, row)
    await db.commit()
    return row


async def set_done(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, todo_id: UUID, done: bool
) -> None:
    at = datetime.now(UTC) if done else None
    if not await repo.set_done(
        db, org_id=org_id, user_id=user_id, todo_id=todo_id, at=at
    ):
        raise NotFound("This line is no longer in your list.")
    await db.commit()


async def remove(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, todo_id: UUID
) -> None:
    if not await repo.remove(db, org_id=org_id, user_id=user_id, todo_id=todo_id):
        raise NotFound("This line is no longer in your list.")
    await db.commit()


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, Any]]]:
    return {"todos": rows_as_dicts(await repo.all_for_org(db, org_id=org_id))}


async def in_period(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, start: datetime, end: datetime
) -> list[Todo]:
    return await repo.in_period(
        db, org_id=org_id, user_id=user_id, start=start, end=end
    )
