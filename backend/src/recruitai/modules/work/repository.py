"""All SQL of works and their agent sessions. Every query filters ``org_id``; the service binds the
org for row-level security (ADR 0055) at each entry point."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import rows_affected
from recruitai.core.run_events import RunEvent
from recruitai.modules.work.models import (
    Claim,
    Evidence,
    SessionStep,
    Work,
    WorkMessage,
    WorkSession,
)

MESSAGES_READ = 50  # newest messages read for a prompt (the window keeps what fits)


async def add_work(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    title: str,
    group: str | None,
    scope: list[str] | None = None,
) -> Work:
    work = Work(
        org_id=org_id, user_id=user_id, title=title, group_name=group, scope=scope
    )
    db.add(work)
    await db.flush()
    await db.refresh(work)
    return work


async def get_work(
    db: AsyncSession,
    *,
    org_id: UUID,
    work_id: UUID,
    lock: bool = False,
    wait: bool = True,
) -> Work | None:
    """``lock``: hold the row until commit (one message at a time on a work). Not ``wait``: None when
    another one holds it."""
    query = select(Work).where(Work.org_id == org_id, Work.id == work_id)
    return await db.scalar(
        query.with_for_update(skip_locked=not wait) if lock else query
    )


async def delete_work(db: AsyncSession, *, org_id: UUID, work: Work) -> None:
    """The work with all that hangs on it (messages, sessions, steps, quotes: by cascade) and its
    sessions' live events, which have no foreign key."""
    sessions = select(WorkSession.id).where(
        WorkSession.org_id == org_id, WorkSession.work_id == work.id
    )
    await db.execute(
        delete(RunEvent).where(
            RunEvent.org_id == org_id,
            RunEvent.kind == "session",
            RunEvent.run_id.in_(sessions),
        )
    )
    await db.execute(delete(Work).where(Work.org_id == org_id, Work.id == work.id))


async def set_scope(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, scope: list[str] | None
) -> bool:
    done = await db.execute(
        update(Work)
        .where(Work.org_id == org_id, Work.id == work_id)
        .values(scope=scope)
    )
    return rows_affected(done) > 0


async def step_proofs(
    db: AsyncSession, *, org_id: UUID, step_ids: list[UUID]
) -> tuple[list[Evidence], list[Claim]]:
    """The evidence and claims the given session steps kept."""
    ev = await db.scalars(
        select(Evidence).where(
            Evidence.org_id == org_id, Evidence.step_id.in_(step_ids)
        )
    )
    cl = await db.scalars(
        select(Claim).where(Claim.org_id == org_id, Claim.step_id.in_(step_ids))
    )
    return list(ev), list(cl)


async def list_works(
    db: AsyncSession, *, org_id: UUID, before: UUID | None, limit: int
) -> list[Work]:
    """Newest first; ids are time-ordered (UUIDv7), so the last id is the cursor."""
    query = select(Work).where(Work.org_id == org_id)
    if before is not None:
        query = query.where(Work.id < before)
    return list(await db.scalars(query.order_by(Work.id.desc()).limit(limit)))


async def add_message(
    db: AsyncSession,
    *,
    org_id: UUID,
    work_id: UUID,
    session_id: UUID | None,
    role: str,
    text: str,
) -> WorkMessage:
    message = WorkMessage(
        org_id=org_id, work_id=work_id, session_id=session_id, role=role, text=text
    )
    db.add(message)
    await db.flush()
    return message


async def messages(
    db: AsyncSession, *, org_id: UUID, work_id: UUID
) -> list[WorkMessage]:
    """The newest messages of a work, oldest first."""
    rows = await db.scalars(
        select(WorkMessage)
        .where(WorkMessage.org_id == org_id, WorkMessage.work_id == work_id)
        .order_by(WorkMessage.created_at.desc(), WorkMessage.id.desc())
        .limit(MESSAGES_READ)
    )
    return list(rows)[::-1]


async def add_session(
    db: AsyncSession,
    *,
    org_id: UUID,
    work_id: UUID,
    user_id: UUID,
    agent_id: UUID | None,
    model: str | None = None,
    **part: Any,
) -> WorkSession:
    """``part``: the columns of an agent that does a part of another session's step."""
    session = WorkSession(
        org_id=org_id, work_id=work_id, user_id=user_id, agent_id=agent_id, model=model,
        **part,
    )  # fmt: skip
    db.add(session)
    await db.flush()
    await db.refresh(session)
    return session


async def get_session(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> WorkSession | None:
    """Always read fresh: another worker may have moved it on."""
    return await db.scalar(
        select(WorkSession)
        .where(WorkSession.org_id == org_id, WorkSession.id == session_id)
        .execution_options(populate_existing=True)
    )


async def sessions_of(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, limit: int
) -> list[WorkSession]:
    """Newest first, without the agents that did a part of one (``parts_of``)."""
    rows = await db.scalars(
        select(WorkSession)
        .where(
            WorkSession.org_id == org_id,
            WorkSession.work_id == work_id,
            WorkSession.parent_id.is_(None),
        )
        .order_by(WorkSession.id.desc())
        .limit(limit)
        .execution_options(populate_existing=True)
    )
    return list(rows)


async def parts_of(
    db: AsyncSession, *, org_id: UUID, parent_id: UUID, n: int | None = None
) -> list[tuple[WorkSession, SessionStep | None]]:
    """The agents that share the session's step ``n`` (None: any of its steps), in the order they
    were given their tasks, each with its newest step."""
    newest = (
        select(SessionStep.session_id, func.max(SessionStep.n).label("n"))
        .where(SessionStep.org_id == org_id)
        .group_by(SessionStep.session_id)
        .subquery()
    )
    query = (
        select(WorkSession, SessionStep)
        .outerjoin(newest, newest.c.session_id == WorkSession.id)
        .outerjoin(
            SessionStep,
            (SessionStep.session_id == newest.c.session_id)
            & (SessionStep.n == newest.c.n),
        )
        .where(WorkSession.org_id == org_id, WorkSession.parent_id == parent_id)
        .order_by(WorkSession.id)
        .execution_options(populate_existing=True)
    )
    if n is not None:
        query = query.where(WorkSession.parent_n == n)
    return [(s, step) for s, step in (await db.execute(query)).all()]


async def live_sessions(
    db: AsyncSession, *, org_id: UUID, user_id: UUID | None, limit: int
) -> list[tuple[UUID, str, UUID, str, datetime, UUID | None, str | None]]:
    """(work id, work title, session id, status, started at, waiting step id, its tool) of the
    sessions running now or waiting for a review, newest first, in one query. ``user_id`` set:
    only that person's waiting sessions (running ones are the whole org's)."""
    waiting = WorkSession.status == "waiting"
    if user_id is not None:
        waiting &= WorkSession.user_id == user_id
    step = (
        (SessionStep.session_id == WorkSession.id)
        & (SessionStep.org_id == org_id)
        & (SessionStep.state == "waiting")
    )
    rows = await db.execute(
        select(
            Work.id,
            Work.title,
            WorkSession.id,
            WorkSession.status,
            WorkSession.started_at,
            SessionStep.id,
            SessionStep.tool_id,
        )
        .join(Work, Work.id == WorkSession.work_id)
        .outerjoin(SessionStep, step)
        .where(
            WorkSession.org_id == org_id,
            Work.org_id == org_id,
            WorkSession.parent_id.is_(None),
            (WorkSession.status == "running") | waiting,
        )
        .order_by(WorkSession.id.desc())
        .limit(limit)
    )
    return [(w, t, i, st, at, sp, tool) for w, t, i, st, at, sp, tool in rows.all()]


async def session_status(
    db: AsyncSession, *, org_id: UUID, session_id: UUID, lock: bool = False
) -> str | None:
    """``lock``: on the session's row until the caller commits, so that a stop or a resume lands before
    what the caller does next, or after it. Taken before any of its steps (one order, no deadlock)."""
    query = select(WorkSession.status).where(
        WorkSession.org_id == org_id, WorkSession.id == session_id
    )
    return await db.scalar(query.with_for_update() if lock else query)


async def step_state(db: AsyncSession, *, org_id: UUID, step_id: UUID) -> str | None:
    return await db.scalar(
        select(SessionStep.state).where(
            SessionStep.org_id == org_id, SessionStep.id == step_id
        )
    )


async def set_session(
    db: AsyncSession,
    *,
    org_id: UUID,
    session_id: UUID,
    ai_uses: int = 0,
    only_from: tuple[str, ...] | None = None,
    **values: Any,
) -> int:
    """Change the session's columns and add ``ai_uses`` to its count; with ``only_from``, only
    while its status is one of those. Ending it stamps ``ended_at``. Returns the rows changed."""
    if values.get("status") in ("done", "failed"):
        values["ended_at"] = datetime.now(UTC)
    query = update(WorkSession).where(
        WorkSession.org_id == org_id, WorkSession.id == session_id
    )
    if only_from is not None:
        query = query.where(WorkSession.status.in_(only_from))
    changed = await db.execute(
        query.values(ai_uses=WorkSession.ai_uses + ai_uses, **values)
    )
    return rows_affected(changed)


async def stale_running(
    db: AsyncSession, *, cutoff: datetime
) -> list[tuple[UUID, UUID]]:
    """Sessions running since before ``cutoff``, every org (the sweep has lifted the org filter)."""
    rows = await db.execute(
        select(WorkSession.org_id, WorkSession.id).where(
            WorkSession.status == "running", WorkSession.started_at < cutoff
        )
    )
    return [(o, i) for o, i in rows.all()]


_JOB = (
    "SELECT 1 FROM procrastinate_jobs j WHERE j.args->>'session_id' = sessions.id::text"
)
_NO_JOB = text(f"NOT EXISTS ({_JOB} AND j.status IN ('todo', 'doing'))")
# its reviewer's job died with the worker before anyone was told (``task_runs`` still says queued)
_NO_REVIEW = text(
    f"EXISTS ({_JOB} AND j.task_name = 'work:review_step' AND j.status = 'failed' AND EXISTS ("
    "SELECT 1 FROM task_runs t WHERE t.id::text = j.args->>'task_run_id' AND t.status = 'queued'))"
)


async def without_job(db: AsyncSession, *, status: str) -> list[tuple[UUID, UUID]]:
    """(org, session) of every ``running`` session no job will move on, or of every ``waiting`` one whose
    reviewer agent died: a worker was killed. Every org (the sweep has lifted the org filter)."""
    rows = await db.execute(
        select(WorkSession.org_id, WorkSession.id).where(
            WorkSession.status == status,
            _NO_JOB if status == "running" else _NO_REVIEW,
        )
    )
    return [(o, i) for o, i in rows.all()]


async def close_review_job(db: AsyncSession, *, org_id: UUID, session_id: UUID) -> None:
    """The person is told instead: the dead reviewer's task ends, so it is found once only."""
    await db.execute(
        text(
            "UPDATE task_runs t SET status = 'failed', error_code = 'review_failed'"
            " FROM procrastinate_jobs j WHERE t.id::text = j.args->>'task_run_id'"
            " AND j.task_name = 'work:review_step' AND j.args->>'session_id' = :s"
            " AND t.status = 'queued' AND t.org_id = :o"
        ),
        {"s": str(session_id), "o": org_id},
    )


async def add_step(
    db: AsyncSession, *, org_id: UUID, session_id: UUID, n: int, **values: Any
) -> SessionStep:
    step = SessionStep(org_id=org_id, session_id=session_id, n=n, **values)
    db.add(step)
    await db.flush()
    await db.refresh(step)
    return step


async def fail_open_steps(
    db: AsyncSession, *, org_id: UUID, session_id: UUID, reason: str
) -> None:
    """The steps still under way when their session ends (several reads can run at once)."""
    await db.execute(
        update(SessionStep)
        .where(
            SessionStep.org_id == org_id,
            SessionStep.session_id == session_id,
            SessionStep.state.in_(
                ("queued", "planning", "planned", "acting", "waiting")
            ),
        )
        .values(state="failed", reason=reason, ended_at=func.now())
    )


async def last_notes(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, before: UUID, not_reason: str
) -> str:
    """The newest working notes the work's earlier sessions left ("" when none), but never those of a
    session that ended with ``not_reason``, nor of an agent that did a part."""
    notes = SessionStep.plan["notes"].astext
    found = await db.scalar(
        select(notes)
        .join(WorkSession, WorkSession.id == SessionStep.session_id)
        .where(
            SessionStep.org_id == org_id,
            WorkSession.org_id == org_id,
            WorkSession.work_id == work_id,
            WorkSession.id < before,
            WorkSession.parent_id.is_(None),
            func.coalesce(WorkSession.reason, "") != not_reason,
            func.coalesce(notes, "") != "",
        )
        .order_by(SessionStep.id.desc())
        .limit(1)
    )
    return found or ""


async def steps(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> list[SessionStep]:
    rows = await db.scalars(
        select(SessionStep)
        .where(SessionStep.org_id == org_id, SessionStep.session_id == session_id)
        .order_by(SessionStep.n)
        .execution_options(populate_existing=True)
    )
    return list(rows)


async def steps_with_todo(
    db: AsyncSession, *, org_id: UUID, session_ids: list[UUID]
) -> list[SessionStep]:
    """Each session's newest step that holds a to-do list (sessions without one are left out)."""
    rows = await db.scalars(
        select(SessionStep)
        .distinct(SessionStep.session_id)
        .where(
            SessionStep.org_id == org_id,
            SessionStep.session_id.in_(session_ids),
            func.jsonb_array_length(SessionStep.plan["todo"]) > 0,
        )
        .order_by(SessionStep.session_id, SessionStep.n.desc())
    )
    return list(rows)


async def last_step(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> SessionStep | None:
    return await db.scalar(
        select(SessionStep)
        .where(SessionStep.org_id == org_id, SessionStep.session_id == session_id)
        .order_by(SessionStep.n.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )


async def claim_step(
    db: AsyncSession, *, org_id: UUID, step_id: UUID, before: str, after: str
) -> bool:
    """Move a step on from ``before``: True for the one caller that did (safe to run twice)."""
    moved = await db.execute(
        update(SessionStep)
        .where(
            SessionStep.org_id == org_id,
            SessionStep.id == step_id,
            SessionStep.state == before,
        )
        .values(state=after)
    )
    return rows_affected(moved) == 1


async def set_step(
    db: AsyncSession, *, org_id: UUID, step_id: UUID, **values: Any
) -> None:
    if values.get("state") in ("ok", "failed"):
        values["ended_at"] = func.now()
    await db.execute(
        update(SessionStep)
        .where(SessionStep.org_id == org_id, SessionStep.id == step_id)
        .values(**values)
    )


async def acting_step(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> UUID | None:
    """The step whose tool is running now (a session runs one step at a time)."""
    return await db.scalar(
        select(SessionStep.id)
        .where(
            SessionStep.org_id == org_id,
            SessionStep.session_id == session_id,
            SessionStep.state == "acting",
        )
        .order_by(SessionStep.n.desc())
        .limit(1)
    )


async def add_proof(db: AsyncSession, row: Evidence | Claim) -> None:
    db.add(row)
    await db.flush()


async def evidence(
    db: AsyncSession, *, org_id: UUID, ids: list[UUID]
) -> list[Evidence]:
    rows = await db.scalars(
        select(Evidence).where(Evidence.org_id == org_id, Evidence.id.in_(ids))
    )
    return list(rows)


async def proofs[P: (Evidence, Claim)](
    db: AsyncSession,
    model: type[P],
    *,
    org_id: UUID,
    work_id: UUID,
    after: UUID | None,
    limit: int,
) -> list[tuple[P, UUID]]:
    """The evidence or claims the work's sessions kept, with their session id, oldest first; what an
    agent kept for its part belongs to the session it worked for."""
    query = (
        select(model, func.coalesce(WorkSession.parent_id, WorkSession.id))
        .join(SessionStep, SessionStep.id == model.step_id)
        .join(WorkSession, WorkSession.id == SessionStep.session_id)
        .where(model.org_id == org_id, WorkSession.work_id == work_id)
    )
    if after is not None:
        query = query.where(model.id > after)
    rows = await db.execute(query.order_by(model.id).limit(limit))
    return [(p, s) for p, s in rows.all()]


async def export_rows(db: AsyncSession, *, org_id: UUID, model: type[Any]) -> list[Any]:
    return list(await db.scalars(select(model).where(model.org_id == org_id)))


async def works_between(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, str, str, datetime]]:
    """(id, title, status, at) of the person's works started in [start, end)."""
    rows = await db.execute(
        select(Work.id, Work.title, Work.status, Work.created_at).where(
            Work.org_id == org_id,
            Work.user_id == user_id,
            Work.created_at >= start,
            Work.created_at < end,
        )
    )
    return [(i, t, s, a) for i, t, s, a in rows]
