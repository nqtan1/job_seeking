"""Works and the agent sessions on them: create a work, start a session (its first step and job in
one commit), read a session's status, export. The steps themselves run in ``loop``."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.core.errors import NotFound
from recruitai.core.export import rows_as_dicts
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.work import loop
from recruitai.modules.work import repository as repo
from recruitai.modules.work.loop import queue
from recruitai.modules.work.models import (
    Claim,
    Evidence,
    SessionStep,
    Work,
    WorkMessage,
    WorkSession,
)

# --- works and starting a session ---------------------------------------------------------------


async def create_work(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, title: str, group: str | None
) -> Work:
    await bind_org(db, org_id)
    work = await repo.add_work(
        db, org_id=org_id, user_id=user_id, title=title, group=group
    )
    await db.commit()
    return work


async def start(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    work_id: UUID,
    message: str,
    agent_id: UUID | None,
) -> tuple[UUID, UUID]:
    """The person's message, a new session with its first step, and its task, in one commit.
    Returns (session id, task id)."""
    await bind_org(db, org_id)
    if await repo.get_work(db, org_id=org_id, work_id=work_id) is None:
        raise NotFound("Work not found.")
    if agent_id is not None:
        await helpers.get_agent(db, org_id=org_id, agent_id=agent_id)  # 404 across orgs
    session = await repo.add_session(
        db, org_id=org_id, work_id=work_id, user_id=user_id, agent_id=agent_id
    )
    await repo.add_message(
        db, org_id=org_id, work_id=work_id, session_id=session.id, role="person",
        text=message,
    )  # fmt: skip
    task_id = await queue(db, org_id=org_id, session_id=session.id, n=1)
    await db.commit()
    return session.id, task_id


async def session_status(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> str | None:
    """None when the org has no such session (the live view answers 404)."""
    await bind_org(db, org_id)
    return await repo.session_status(db, org_id=org_id, session_id=session_id)


async def session_user(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> UUID | None:
    """Whose session it is (the AI quota and the tool calls are theirs)."""
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    return session.user_id if session else None


async def fail_stale(db: AsyncSession, *, now: datetime) -> int:
    """Backstop for a killed worker: every session still ``running`` past its time limit (and a
    grace) ends with ``timeout`` and an error event. Cross-org: only the privacy sweep calls it,
    after lifting the org filter (ADR 0055)."""
    stale = await loop.stale(db, now=now)
    for org_id, session_id in stale:
        await loop.fail(
            db, org_id=org_id, session_id=session_id, code="timeout",
            statuses=("running",),
        )  # fmt: skip
    return len(stale)


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, Any]]]:
    await bind_org(db, org_id)
    tables = {
        "works": Work,
        "work_messages": WorkMessage,
        "sessions": WorkSession,
        "session_steps": SessionStep,
        "evidence": Evidence,
        "claims": Claim,
    }
    return {
        name: rows_as_dicts(await repo.export_rows(db, org_id=org_id, model=model))
        for name, model in tables.items()
    }
