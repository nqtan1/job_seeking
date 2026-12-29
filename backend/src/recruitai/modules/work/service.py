"""Works and the agent sessions on them: list, read and create works, a message that starts a
session (its first step and job in one commit), the session's steps, the person's review of a
waiting step, the sources a work cited, export. The steps themselves run in ``loop``."""

from datetime import datetime
from typing import Any, Literal, cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.routing import check_choice
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.db import bind_org, end_bypass_rls
from recruitai.core.errors import Conflict, Forbidden, NotFound
from recruitai.core.export import rows_as_dicts
from recruitai.core.sensitive import hide
from recruitai.core.storage import Storage
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.coach import files
from recruitai.modules.coach.schemas import ChatFileOut
from recruitai.modules.documents import library
from recruitai.modules.work import agents, delegate, review, todo, trace
from recruitai.modules.work import repository as repo
from recruitai.modules.work.loop import enqueue_step, queue
from recruitai.modules.work.models import (
    Claim,
    Evidence,
    SessionStep,
    Work,
    WorkMessage,
    WorkSession,
)
from recruitai.modules.work.schemas import (
    ClaimOut,
    ClaimsOut,
    ReviewOut,
    SessionOut,
    SessionStepOut,
    SourceOut,
    SourcesOut,
    TraceOut,
    WorkDetail,
    WorkMessageOut,
    WorkOut,
    WorksOut,
)

# Newest messages and sessions a work's page shows (older ones are left out).
SESSIONS_SHOWN = 20


class ReviewPending(Conflict):
    code = "review_pending"
    default_detail = "Approve or reject the waiting step first."


class SessionRunning(Conflict):
    code = "session_running"
    default_detail = "The agent is still working on this. Wait for it to finish."


def work_out(work: Work) -> WorkOut:
    return WorkOut.model_validate(
        {
            "id": work.id,
            "title": work.title,
            "group": work.group_name,
            "status": work.status,
            "created_at": work.created_at,
        }
    )


# --- works and messages -------------------------------------------------------------------------


async def create_work(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    title: str,
    group: str | None,
    message: str | None = None,
    scope: list[UUID] | None = None,
    carried: tuple[Storage, list[UUID]] | None = None,
) -> Work:
    """The work and, with a first ``message``, its first session, in one commit. ``carried``: files
    of the chat it comes from, copied with the message."""
    await bind_org(db, org_id)
    kept = await library.check_scope(db, org_id=org_id, ids=scope)
    work = await repo.add_work(
        db,
        org_id=org_id,
        user_id=user_id,
        title=hide(title)[:200],
        group=group,
        scope=kept,
    )
    if message is not None:
        copies = None
        if carried:
            home = files.Home(org_id, work.id, "work")
            copies = await files.carry(db, *carried, home)
        await _start(db, org_id, user_id, work.id, message, None, file_ids=copies)
    await db.commit()
    return work


async def post_message(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    work_id: UUID,
    message: str,
    agent_id: UUID | None,
    file_ids: list[UUID] | None = None,
    model: str | None = None,
) -> tuple[UUID, UUID | None]:
    """The person's message with its files, a new session with its first step, and its task, in one
    commit; the session reads the work's earlier messages and files. While the last session runs, the
    message joins it: the agent reads it at its next step (no task then). Refused while it waits for a
    review. ``model``: the person's pick, for a new session. Returns (session id, task id)."""
    check_choice(get_settings(), model)
    await bind_org(db, org_id)
    if await repo.get_work(db, org_id=org_id, work_id=work_id, lock=True) is None:
        raise NotFound("Work not found.")
    last = await repo.sessions_of(db, org_id=org_id, work_id=work_id, limit=1)
    if last and last[0].status == "waiting":
        raise ReviewPending()
    if agent_id is not None:
        await helpers.get_agent(db, org_id=org_id, agent_id=agent_id)  # 404 across orgs
    home = files.Home(org_id, work_id, "work")
    _, own = await files.for_turn(db, home, file_ids=file_ids or [])
    if last and last[0].status == "running":
        if last[0].user_id != user_id:  # it acts as its person: nobody else steers it
            raise SessionRunning()
        await _say(db, org_id, work_id, last[0].id, message, [f.id for f in own])
        await db.commit()
        return last[0].id, None
    started = await _start(
        db, org_id, user_id, work_id, message, agent_id, model, [f.id for f in own]
    )
    await db.commit()
    return started


async def _start(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    work_id: UUID,
    message: str,
    agent_id: UUID | None,
    model: str | None = None,
    file_ids: list[UUID] | None = None,
) -> tuple[UUID, UUID]:
    """A session, the person's message and the first step's job (the caller commits)."""
    session = await repo.add_session(
        db, org_id=org_id, work_id=work_id, user_id=user_id, agent_id=agent_id,
        model=model,
    )  # fmt: skip
    await _say(db, org_id, work_id, session.id, message, file_ids or [])
    task_id = await queue(db, org_id=org_id, session_id=session.id, n=1)
    return session.id, task_id


async def _say(
    db: AsyncSession, org_id: UUID, work_id: UUID, session_id: UUID, message: str,
    file_ids: list[UUID],
) -> None:  # fmt: skip
    """The person's message in a session, with its files (the caller commits)."""
    said = await repo.add_message(
        db, org_id=org_id, work_id=work_id, session_id=session_id, role="person",
        text=hide(message),
    )  # fmt: skip
    if file_ids:
        home = files.Home(org_id, work_id, "work")
        await files.attach(db, home, file_ids=file_ids, message_id=said.id)


async def list_works(
    db: AsyncSession, *, org_id: UUID, cursor: UUID | None, limit: int
) -> WorksOut:
    await bind_org(db, org_id)
    rows = await repo.list_works(db, org_id=org_id, before=cursor, limit=limit + 1)
    page = rows[:limit]
    more = len(rows) > limit
    return WorksOut(
        items=[work_out(w) for w in page], next=page[-1].id if more else None
    )


async def get_work(db: AsyncSession, *, org_id: UUID, work_id: UUID) -> WorkDetail:
    await bind_org(db, org_id)
    work = await repo.get_work(db, org_id=org_id, work_id=work_id)
    if work is None:
        raise NotFound("Work not found.")
    said = await repo.messages(db, org_id=org_id, work_id=work_id)
    sent = await files.sent(db, files.Home(org_id, work_id, "work"))
    runs = await repo.sessions_of(
        db, org_id=org_id, work_id=work_id, limit=SESSIONS_SHOWN
    )
    lists = {
        s.session_id: todo.current([s])
        for s in await repo.steps_with_todo(
            db, org_id=org_id, session_ids=[r.id for r in runs]
        )
    }
    return WorkDetail.model_validate(
        {
            **work_out(work).model_dump(),
            "scope": await library.scope_items(db, org_id=org_id, ids=work.scope or ()),
            "messages": [
                WorkMessageOut(
                    id=m.id,
                    role=cast(Literal["person", "agent"], m.role),
                    text=m.text,
                    session_id=m.session_id,
                    created_at=m.created_at,
                    files=[
                        ChatFileOut.model_validate(f, from_attributes=True)
                        for f in sent.get(m.id, [])
                    ],
                )
                for m in said
            ],
            "sessions": [
                SessionOut.model_validate(r, from_attributes=True).model_copy(
                    update={
                        "todo": lists.get(r.id, []),
                        "can_resume": review.can_resume(r, newest=i == 0),
                    }
                )
                for i, r in enumerate(runs)
            ],
        }
    )


async def set_scope(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, scope: list[UUID]
) -> WorkDetail:
    """Replace the papers the work's sessions search (the next session reads the new list)."""
    await bind_org(db, org_id)
    work = await repo.get_work(db, org_id=org_id, work_id=work_id)
    if work is None:
        raise NotFound("Work not found.")
    kept = await library.check_scope(db, org_id=org_id, ids=scope, had=work.scope)
    if not await repo.set_scope(db, org_id=org_id, work_id=work_id, scope=kept):
        raise NotFound("Work not found.")
    await db.commit()
    return await get_work(db, org_id=org_id, work_id=work_id)


async def delete_work(
    db: AsyncSession,
    storage: Storage,
    *,
    org_id: UUID,
    user_id: UUID,
    role: str,
    work_id: UUID,
) -> None:
    """For good, by its person or an owner, with its files (their objects first, so a failure can be
    tried again). Refused while the agent works on it: a paid call would end with nowhere to put its
    answer. One waiting for a review may go (nothing runs)."""
    await bind_org(db, org_id)
    work = await repo.get_work(db, org_id=org_id, work_id=work_id, lock=True)
    if work is None:
        raise NotFound("Work not found.")
    if role != "owner" and work.user_id != user_id:
        raise Forbidden(
            "Only the person who started this work or an owner may delete it."
        )
    last = await repo.sessions_of(db, org_id=org_id, work_id=work_id, limit=1)
    if last and last[0].status == "running":
        raise SessionRunning()
    await files.drop_folder(db, storage, files.Home(org_id, work_id, "work"))
    await repo.delete_work(db, org_id=org_id, work=work)
    await db.commit()


async def session_trace(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, session_id: UUID
) -> TraceOut:
    return await trace.build(db, org_id=org_id, work_id=work_id, session_id=session_id)


async def sources(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, cursor: UUID | None, limit: int
) -> SourcesOut:
    """The quotes the work's sessions kept, oldest first, each with where the reader opens it."""
    await bind_org(db, org_id)
    if await repo.get_work(db, org_id=org_id, work_id=work_id) is None:
        raise NotFound("Work not found.")
    rows = await repo.proofs(
        db, Evidence, org_id=org_id, work_id=work_id, after=cursor, limit=limit + 1
    )
    page = rows[:limit]
    return SourcesOut(
        items=[_source_out(e, session_id) for e, session_id in page],
        next=page[-1][0].id if len(rows) > limit else None,
    )


async def claims(
    db: AsyncSession, *, org_id: UUID, work_id: UUID, cursor: UUID | None, limit: int
) -> ClaimsOut:
    """What the work's sessions stated from their sources, oldest first, each checked by code."""
    await bind_org(db, org_id)
    if await repo.get_work(db, org_id=org_id, work_id=work_id) is None:
        raise NotFound("Work not found.")
    rows = await repo.proofs(
        db, Claim, org_id=org_id, work_id=work_id, after=cursor, limit=limit + 1
    )
    page = rows[:limit]
    return ClaimsOut(
        items=[
            ClaimOut(
                id=c.id,
                text=c.text,
                verified=c.verified,
                evidence_ids=c.evidence_ids,
                session_id=session_id,
                created_at=c.created_at,
            )
            for c, session_id in page
        ],
        next=page[-1][0].id if len(rows) > limit else None,
    )


def _source_out(row: Evidence, session_id: UUID) -> SourceOut:
    return SourceOut.model_validate(
        {
            "id": row.id,
            "kind": row.kind,
            "quote": row.quote,
            "url": row.url,
            "title": row.title,
            "document_id": row.document_id,
            "cite": row.location,
            "session_id": session_id,
            "created_at": row.created_at,
        }
    )


# --- a session's steps and the person's review --------------------------------------------------


async def steps(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> list[SessionStepOut]:
    """Every step of the session in order (a session has at most ``session_max_steps``)."""
    await bind_org(db, org_id)
    if await repo.get_session(db, org_id=org_id, session_id=session_id) is None:
        raise NotFound("Session not found.")
    parts = await repo.parts_of(db, org_id=org_id, parent_id=session_id)
    return [
        _step_out(s, agents.progress([p for p in parts if p[0].parent_n == s.n]))
        for s in await repo.steps(db, org_id=org_id, session_id=session_id)
    ]


def _step_out(step: SessionStep, shared: list[dict[str, Any]]) -> SessionStepOut:
    plan = step.plan or {}
    title = step.tool_id or ("answer" if plan.get("done") else "plan")
    return SessionStepOut.model_validate(
        {
            "id": step.id,
            "n": step.n,
            "title": title,
            "state": step.state,
            "tool_id": step.tool_id,
            "thought": plan.get("thought", ""),
            "notes": plan.get("notes", ""),
            "reason": step.reason,
            "inputs": {a["name"]: a["value"] for a in plan.get("inputs", [])},
            "result": step.result,
            "todo": plan.get("todo") or [],
            "agents": shared,
        }
    )


async def _may_review(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, role: str, session_id: UUID
) -> None:
    """Anyone in the org may read a session; only its person or an owner may decide."""
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    if session is None:
        raise NotFound("Session not found.")
    if role != "owner" and session.user_id != user_id:
        raise Forbidden(
            "Only the person who started this session or an owner may decide."
        )


async def _after(db: AsyncSession, org_id: UUID, session_id: UUID) -> ReviewOut:
    await bind_org(db, org_id)  # the decision's commit ended the transaction
    status = await repo.session_status(db, org_id=org_id, session_id=session_id)
    return ReviewOut.model_validate({"session_id": session_id, "status": status})


async def approve(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    role: str,
    session_id: UUID,
    inputs: dict[str, str] | None = None,
) -> ReviewOut:
    """Queue the waiting step to run as the person's, as planned or with their ``inputs``.
    Twice runs it once."""
    await _may_review(
        db, org_id=org_id, user_id=user_id, role=role, session_id=session_id
    )
    await review.approve(
        db, org_id=org_id, user_id=user_id, session_id=session_id, inputs=inputs
    )
    return await _after(db, org_id, session_id)


async def reject(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    role: str,
    session_id: UUID,
    note: str | None,
) -> ReviewOut:
    """Skip the waiting step: the session goes on without its effect."""
    await _may_review(
        db, org_id=org_id, user_id=user_id, role=role, session_id=session_id
    )
    await review.reject(db, org_id=org_id, session_id=session_id, note=note)
    return await _after(db, org_id, session_id)


async def stop(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, role: str, session_id: UUID
) -> ReviewOut:
    """End the session now, by its person or an owner."""
    await _may_review(
        db, org_id=org_id, user_id=user_id, role=role, session_id=session_id
    )
    await review.stop(db, org_id=org_id, session_id=session_id)
    return await _after(db, org_id, session_id)


async def resume(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, role: str, session_id: UUID
) -> ReviewOut:
    """Take a failed or stopped session up again where it was."""
    await _may_review(
        db, org_id=org_id, user_id=user_id, role=role, session_id=session_id
    )
    await review.resume(db, org_id=org_id, session_id=session_id)
    return await _after(db, org_id, session_id)


async def live_sessions(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, role: str, limit: int
) -> list[tuple[UUID, str, UUID, str, datetime, UUID | None, str | None]]:
    """Sessions running now or waiting for a review, for the Today brief (one query after the
    bind). A waiting one shows only to whoever may decide it: its person or an owner (the rule
    of ``approve`` and ``reject``)."""
    await bind_org(db, org_id)
    return await repo.live_sessions(
        db, org_id=org_id, user_id=None if role == "owner" else user_id, limit=limit
    )


async def session_status(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> str | None:
    """None when the org has no such session (the live view answers 404)."""
    await bind_org(db, org_id)
    return await repo.session_status(db, org_id=org_id, session_id=session_id)


async def _status_reader(call: registry.Call) -> dict[str, Any] | None:
    """The ``session_status`` reader: the live view reads a session's status through
    ``core.tools`` (agents imports no work service)."""
    found = await session_status(
        call.db, org_id=call.org_id, session_id=UUID(call.get("session_id"))
    )
    return None if found is None else {"status": found}


registry.register_reader("session_status", _status_reader)


async def session_user(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> UUID | None:
    """Whose session it is (the AI quota and the tool calls are theirs)."""
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    return session.user_id if session else None


async def fail_stale(db: AsyncSession, *, now: datetime) -> int:
    """Backstop for a killed worker: every session still ``running`` past its time limit (and a
    grace) ends with ``timeout`` and an error event; one still within its time gets its job back (a step stored
    before its tool ran goes on, one cut mid-call is failed by ``loop.step``); and a person whose
    reviewer agent died is asked. Cross-org: only the privacy sweep calls it, after lifting the org filter
    (ADR 0055)."""
    stale = await review.stale(db, now=now)
    lost = await repo.without_job(db, status="running")
    unasked = await repo.without_job(db, status="waiting")
    await end_bypass_rls(db)  # each write below binds its own org
    for org_id, session_id in set(lost) - set(stale):
        await bind_org(db, org_id)
        await enqueue_step(db, org_id=org_id, session_id=session_id)
        await db.commit()
    for org_id, session_id in unasked:
        await bind_org(db, org_id)
        await repo.close_review_job(db, org_id=org_id, session_id=session_id)
        await db.commit()
        await delegate.hand_over(db, org_id=org_id, session_id=session_id)
    for org_id, session_id in stale:
        await review.fail(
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


async def works_between(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, str, str, datetime]]:
    await bind_org(db, org_id)
    return await repo.works_between(
        db, org_id=org_id, user_id=user_id, start=start, end=end
    )
