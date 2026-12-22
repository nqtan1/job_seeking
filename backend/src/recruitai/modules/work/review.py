"""The person's review of a session step that waits for them (approve, edit, reject) and the
end of a session nothing will finish (a broken step, a killed worker). Approving never runs the
tool here: the step is stored as the person's and its job runs it (``loop``)."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.db import bind_org
from recruitai.core.errors import Conflict, NotFound, ValidationFailed
from recruitai.modules.work import repository as repo
from recruitai.modules.work.loop import (
    APPROVED_BY,
    Arg,
    Next,
    enqueue_step,
    next_step,
    offered,
    stop,
)
from recruitai.modules.work.models import SessionStep, WorkSession

STALE_GRACE = timedelta(minutes=10)  # a step may still be inside a long tool call


class SessionNotWaiting(Conflict):
    code = "session_not_waiting"
    default_detail = "Nothing is waiting for your approval in this session."


async def waiting(
    db: AsyncSession, *, org_id: UUID, session_id: UUID
) -> tuple[WorkSession, SessionStep]:
    """The session and its step waiting for the person (404 if none such, 409 if not waiting)."""
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    if session is None:
        raise NotFound("Session not found.")
    current = await repo.last_step(db, org_id=org_id, session_id=session_id)
    if current is None or current.state != "waiting":
        raise SessionNotWaiting()
    return session, current


async def _resume(
    db: AsyncSession, session: WorkSession, current: SessionStep, after: str
) -> None:
    """Claim the waiting step (moving it to ``after``, once: 409 for a second caller) and let the
    session run again. The minutes limit is the agent's working time: the person's wait is added
    to its start."""
    org = session.org_id
    if not await repo.claim_step(
        db, org_id=org, step_id=current.id, before="waiting", after=after
    ):
        raise SessionNotWaiting()
    waited = datetime.now(UTC) - (current.ended_at or datetime.now(UTC))
    await repo.set_session(
        db, org_id=org, session_id=session.id, status="running", reason=None,
        started_at=session.started_at + waited,
    )  # fmt: skip


def _edited(plan: Next, tool: registry.Tool | None, inputs: dict[str, str]) -> Next:
    """The plan with the person's inputs: only the tool's declared names, its required ones
    present (422 otherwise)."""
    names = {n for n, _ in tool.inputs} if tool else set()
    required = {n for n, req in tool.inputs if req} if tool else set()
    if not inputs.keys() <= names or not required <= inputs.keys():
        raise ValidationFailed("These inputs do not match the step's tool.")
    return plan.model_copy(
        update={"inputs": [Arg(name=k, value=v) for k, v in inputs.items()]}
    )


async def approve(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    session_id: UUID,
    inputs: dict[str, str] | None = None,
    by: str | None = None,
) -> None:
    """(``by``: a reviewer agent decided instead, ``agent:<id>``, see ``delegate``.) The person approved the waiting step, as planned or with their own ``inputs``: it is
    stored as theirs (``planned``, with who approved it) and its job runs the tool once as them
    (``via="confirm"``), then the session goes on. Approving twice: 409 for the second."""
    session, current = await waiting(db, org_id=org_id, session_id=session_id)
    plan = Next.model_validate(current.plan)
    if inputs is not None:
        tool = (await offered(db, org_id, get_settings())).get(plan.tool)
        plan = _edited(plan, tool, inputs)
    await _resume(db, session, current, "planned")
    stored = {"schema_version": 1, **plan.model_dump(), APPROVED_BY: by or str(user_id)}
    await repo.set_step(
        db, org_id=org_id, step_id=current.id, ended_at=None, plan=stored
    )
    await enqueue_step(db, org_id=org_id, session_id=session_id)
    await db.commit()


async def reject(
    db: AsyncSession, *, org_id: UUID, session_id: UUID, note: str | None
) -> None:
    """The person said no: the step ends ``failed`` with ``needs_review`` and its effect never
    happens; the model sees the refusal (and the person's note) and the session goes on."""
    session, current = await waiting(db, org_id=org_id, session_id=session_id)
    await _resume(db, session, current, "failed")
    await repo.set_step(
        db, org_id=org_id, step_id=current.id, reason="needs_review",
        ended_at=datetime.now(UTC), result={"rejected": note or "The person said no."},
    )  # fmt: skip
    tool = current.tool_id or "plan"
    await next_step(db, session, current, "failed", tool, "needs_review")


async def stale(db: AsyncSession, *, now: datetime) -> list[tuple[UUID, UUID]]:
    """(org id, session id) of every session still ``running`` past its time limit and a grace:
    its worker died (a kill skips every ``finally``), nothing would ever end it. Across orgs: the
    caller has lifted the org filter (privacy sweep)."""
    limit = timedelta(minutes=get_settings().session_max_minutes) + STALE_GRACE
    return await repo.stale_running(db, cutoff=now - limit)


async def fail(
    db: AsyncSession,
    *,
    org_id: UUID,
    session_id: UUID,
    code: str,
    statuses: tuple[str, ...] = ("running", "waiting"),
) -> None:
    """A step broke on something unexpected: end the session so it never hangs in ``running``."""
    await db.rollback()
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    current = await repo.last_step(db, org_id=org_id, session_id=session_id)
    if session is None or current is None or session.status not in statuses:
        return
    await stop(
        db, session, current, code, title=current.tool_id or "plan", only_from=statuses
    )
