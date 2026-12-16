"""The agent loop on a work. A session runs one step per task: claim the step, check the
limits, plan (one model call, its answer stored before anything else), then **one** tool call through
the authority gate, store the outcome and an event, queue the next step. It stops on an answer, a
step that needs the person (``waiting``), a refusal or a limit.

Safe to run twice: a step is claimed by moving its state with ``UPDATE … WHERE state = …``; a step
found mid-plan or mid-tool (a crashed worker) is failed, never redone, so no paid call and no effect
happens twice. The session's jobs share one queue lock: never two at once."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway, generate_retrying_invalid
from recruitai.ai.prompts.session import FEATURE
from recruitai.config import Settings, get_settings
from recruitai.core import run_events, tool_calls
from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Denied, Level, NeedsReview, Reason
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError, Conflict, NotFound, ValidationFailed
from recruitai.core.tasks import enqueue
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.agents.helpers.authority import guidance
from recruitai.modules.work import repository as repo
from recruitai.modules.work.context import RESULT_CHARS, build_context, clip
from recruitai.modules.work.models import SessionStep, WorkSession

STEP_TASK = "work:session_step"  # registered by the worker (namespace "work")
STEP_KIND = "work.session_step"
# ponytail: a flat estimate per model call; real prices per model when ai_calls carries a cost
EUR_PER_AI_USE = 0.02
Limit = Literal["steps", "ai_uses", "minutes", "eur"]
STALE_GRACE = timedelta(minutes=10)  # a step may still be inside a long tool call


class Arg(BaseModel):
    name: str = Field(max_length=64)
    value: str = Field(max_length=2_000)


class Next(BaseModel):
    """The model's answer for one step (stored on the step with ``schema_version``)."""

    done: bool
    tool: str = Field("", max_length=64)
    inputs: list[Arg] = Field(default_factory=list, max_length=10)
    answer: str = Field("", max_length=4_000)


class SessionNotWaiting(Conflict):
    code = "session_not_waiting"
    default_detail = "Nothing is waiting for your approval in this session."


async def queue(db: AsyncSession, *, org_id: UUID, session_id: UUID, n: int) -> UUID:
    await repo.add_step(db, org_id=org_id, session_id=session_id, n=n)
    return await enqueue(
        db,
        task=STEP_TASK,
        org_id=org_id,
        kind=STEP_KIND,
        task_kwargs={"org_id": str(org_id), "session_id": str(session_id)},
        lock=f"session:{session_id}",
    )


# --- the loop -----------------------------------------------------------------------------------


def over_limit(
    session: WorkSession, n: int, settings: Settings, now: datetime
) -> tuple[Reason, Limit] | None:
    """The first limit the next step (number ``n``, one more model call) would cross."""
    if n > settings.session_max_steps:
        return "cap_reached", "steps"
    if spend := over_spend(session.ai_uses + 1, settings):
        return "cap_reached", spend
    if now - session.started_at >= timedelta(minutes=settings.session_max_minutes):
        return "timeout", "minutes"
    return None


def over_spend(uses: int, settings: Settings) -> Limit | None:
    """The AI limit ``uses`` model calls in all would cross: the plan's own, or a tool's."""
    if uses > settings.session_max_ai_uses:
        return "ai_uses"
    if uses * EUR_PER_AI_USE > settings.session_max_eur:
        return "eur"
    return None


@dataclass(frozen=True)
class SessionCall(registry.Call):
    """A tool call of a session: the gate's audit row names the session (``authority_events``)."""

    session_id: UUID | None = None


async def offered(
    db: AsyncSession, org_id: UUID, settings: Settings
) -> dict[str, registry.Tool]:
    """The tools a session may pick: runnable alone, no job, not the engine's own, plus the org's
    own approved tools (its MCP servers). The authority gate still decides each call."""
    built_in = {
        t.id: t
        for t in registry.all().values()
        if registry.has_handler(t.id)
        and not (t.chat_only or t.flow_only or t.pauses or t.starts_runs or t.needs_job)
        and (t.flag is None or getattr(settings, t.flag))
    }
    return built_in | {t.id: t for t in await registry.org_tools(db, org_id)}


def _event(
    step: SessionStep, state: str, *, title: str, tool: str | None = None,
    reason: str = "ok",
) -> dict[str, Any]:  # fmt: skip
    return {
        "id": str(step.id),
        "node_id": None,  # sessions have no graph
        "title": title,
        "state": state,
        "tool_id": tool,
        "reason": reason,
    }


async def _emit(
    db: AsyncSession, session: WorkSession, kind: str, step: dict[str, Any]
) -> None:
    await run_events.emit(
        db, org_id=session.org_id, run_id=session.id, event_type=kind, step=step,
        kind="session",
    )  # fmt: skip


async def _stop(
    db: AsyncSession,
    session: WorkSession,
    step: SessionStep,
    reason: str,
    *,
    title: str,
    tool: str | None = None,
    limit: Limit | None = None,
) -> None:
    """The step failed and the session ends with it."""
    org = session.org_id
    await repo.set_step(db, org_id=org, step_id=step.id, state="failed", reason=reason)
    await repo.set_session(
        db, org_id=org, session_id=session.id, status="failed", reason=reason,
        stopped_by=limit,
    )  # fmt: skip
    await _emit(
        db, session, "error", _event(step, "failed", title=title, tool=tool, reason=reason)
    )  # fmt: skip
    await db.commit()


async def step(
    db: AsyncSession, llm: LLMGateway, *, org_id: UUID, session_id: UUID
) -> bool:
    """Run the session's current step (the task's body). True when the next step is queued."""
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    current = await repo.last_step(db, org_id=org_id, session_id=session_id)
    if session is None or current is None or session.status != "running":
        return False
    # a worker died mid-call here: fail the step, never pay or act twice
    if current.state in ("planning", "acting"):
        await _stop(db, session, current, "timeout", title=current.tool_id or "plan")
        return False
    if current.state == "planned":
        return await _act(db, llm, session, current, Next.model_validate(current.plan))
    if current.state != "queued" or not await repo.claim_step(
        db, org_id=org_id, step_id=current.id, before="queued", after="planning"
    ):
        return False  # done already, or another job has it
    settings = get_settings()
    if crossed := over_limit(session, current.n, settings, datetime.now(UTC)):
        await _stop(db, session, current, crossed[0], title="plan", limit=crossed[1])
        return False
    await _emit(db, session, "step", _event(current, "running", title="plan"))
    await db.commit()
    plan = await _plan(db, llm, session, current, settings)
    if plan is None:
        return False
    if plan.done:
        await _answer(db, session, current, plan.answer)
        return False
    return await _act(db, llm, session, current, plan)


async def _plan(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    settings: Settings,
) -> Next | None:
    """One model call. Its answer is stored (state ``planned``) before the tool runs."""
    org = session.org_id
    work = await repo.get_work(db, org_id=org, work_id=session.work_id)
    said = await repo.messages(db, org_id=org, work_id=session.work_id)
    earlier = await repo.steps(db, org_id=org, session_id=session.id)
    skills, lessons = await guidance(
        db, org_id=org, agent_id=session.agent_id, work_id=session.work_id
    )
    system, parts = build_context(
        title=work.title if work else "",
        messages=[(m.role, m.text) for m in said],
        steps=[s for s in earlier if s.n < current.n],
        tools=list((await offered(db, org, settings)).values()),
        skills=skills,
        lessons=lessons,
    )
    await db.commit()  # nothing held open across the model call
    try:
        plan = await generate_retrying_invalid(
            llm, schema=Next, system=system, parts=parts, feature=FEATURE
        )
    except AppError as exc:  # quota, outage: the session ends, the call is not retried
        await _stop(db, session, current, exc.code, title="plan")
        return None
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="planned",
        plan={"schema_version": 1, **plan.model_dump()}, tool_id=plan.tool or None,
    )  # fmt: skip
    await repo.set_session(db, org_id=org, session_id=session.id, ai_uses=1)
    await db.commit()
    return plan


async def _answer(
    db: AsyncSession, session: WorkSession, current: SessionStep, answer: str
) -> None:
    org = session.org_id
    await repo.add_message(
        db, org_id=org, work_id=session.work_id, session_id=session.id, role="agent",
        text=registry.visible(answer).strip() or "…",
    )  # fmt: skip
    await repo.set_step(db, org_id=org, step_id=current.id, state="ok", reason="ok")
    await repo.set_session(
        db, org_id=org, session_id=session.id, status="done", reason="ok"
    )
    await _emit(db, session, "done", _event(current, "ok", title="answer"))
    await db.commit()


async def _level(db: AsyncSession, session: WorkSession) -> Level:
    """The agent's level now (lowering it takes effect at the next step); no agent = level 3."""
    if session.agent_id is None:
        return 3
    agent = await helpers.get_agent(
        db, org_id=session.org_id, agent_id=session.agent_id
    )
    return cast(Level, agent.level)


async def _act(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
) -> bool:
    if not await repo.claim_step(
        db, org_id=session.org_id, step_id=current.id, before="planned", after="acting"
    ):
        return False
    level = await _level(db, session)
    actor = Actor(
        session.org_id, session.user_id, "owner", "session", session.agent_id, level
    )
    return await _run_tool(db, llm, session, current, plan, actor)


async def _run_tool(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    actor: Actor,
) -> bool:
    """The step's one tool call through the gate (claimed ``acting`` by the caller). A tool's own
    failure is shown to the model at the next step; a refusal or an outage ends the session."""
    org = session.org_id
    tool = (await offered(db, org, get_settings())).get(plan.tool)
    if tool is None:  # not a tool it was offered
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason="not_configured"
        )
        return await _next(db, session, current, "failed", plan.tool, "not_configured")
    fresh = await repo.get_session(db, org_id=org, session_id=session.id)
    used = fresh.ai_uses if fresh else session.ai_uses
    if tool.ai_uses and (spend := over_spend(used + tool.ai_uses, get_settings())):
        await _stop(
            db,
            session,
            current,
            "cap_reached",
            title=tool.id,
            tool=tool.id,
            limit=spend,
        )
        return False
    names = {n for n, _ in tool.inputs}
    values = {a.name: a.value for a in plan.inputs if a.name in names}
    await _emit(
        db, session, "step", _event(current, "running", title=tool.id, tool=tool.id)
    )
    await db.commit()  # the claim and the event are visible before the tool runs
    call = SessionCall(db, llm, org, session.user_id, None, values, session.id)
    try:
        out = await tool_calls.invoke(tool, call, actor=actor)
    except NeedsReview:
        await _wait(db, session, current, tool.id)
        return False
    except Denied as exc:
        await _stop(db, session, current, exc.reason, title=tool.id, tool=tool.id)
        return False
    except registry.ToolFailed as exc:
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason=exc.code
        )
        await repo.set_session(
            db, org_id=org, session_id=session.id, ai_uses=tool.ai_uses
        )
        return await _next(db, session, current, "failed", tool.id, exc.code)
    except AppError as exc:  # a quota or an outage: the session ends
        await _stop(db, session, current, exc.code, title=tool.id, tool=tool.id)
        return False
    out.pop(
        registry.SUGGESTIONS, None
    )  # shown with grounded results only, never stored here
    result = {k: clip(registry.visible(v), RESULT_CHARS) for k, v in out.items()}
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="ok", reason="ok", result=result
    )
    await repo.set_session(db, org_id=org, session_id=session.id, ai_uses=tool.ai_uses)
    return await _next(db, session, current, "ok", tool.id, "ok")


async def _next(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    state: str,
    tool: str,
    reason: str,
) -> bool:
    """The step's outcome event and the next step with its job, in one commit."""
    await _emit(
        db, session, "step", _event(current, state, title=tool, tool=tool, reason=reason)
    )  # fmt: skip
    await queue(db, org_id=session.org_id, session_id=session.id, n=current.n + 1)
    await db.commit()
    return True


async def _wait(
    db: AsyncSession, session: WorkSession, current: SessionStep, tool: str
) -> None:
    org = session.org_id
    await repo.set_step(  # ended_at: when the wait began (the clock stops, see ``approve``)
        db, org_id=org, step_id=current.id, state="waiting", reason="needs_review",
        ended_at=datetime.now(UTC),
    )  # fmt: skip
    await repo.set_session(
        db, org_id=org, session_id=session.id, status="waiting", reason="needs_review"
    )
    review = _event(current, "waiting", title=tool, tool=tool, reason="needs_review")
    await _emit(db, session, "review", review)
    await db.commit()


async def _waiting(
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
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    session_id: UUID,
    inputs: dict[str, str] | None = None,
) -> bool:
    """The person approved the waiting step, as planned or with their own ``inputs``: its tool
    runs now as theirs (``via="confirm"``), then the session goes on from the next step. Approving
    twice runs it once."""
    session, current = await _waiting(db, org_id=org_id, session_id=session_id)
    plan = Next.model_validate(current.plan)
    if inputs is not None:
        tool = (await offered(db, org_id, get_settings())).get(plan.tool)
        plan = _edited(plan, tool, inputs)
    await _resume(db, session, current, "acting")
    stored = {"schema_version": 1, **plan.model_dump()}
    await repo.set_step(
        db, org_id=org_id, step_id=current.id, ended_at=None, plan=stored
    )
    actor = tool_calls.person_actor(org_id, user_id, "confirm")
    return await _run_tool(db, llm, session, current, plan, actor)


async def reject(
    db: AsyncSession, *, org_id: UUID, session_id: UUID, note: str | None
) -> None:
    """The person said no: the step ends ``failed`` with ``needs_review`` and its effect never
    happens; the model sees the refusal (and the person's note) and the session goes on."""
    session, current = await _waiting(db, org_id=org_id, session_id=session_id)
    await _resume(db, session, current, "failed")
    await repo.set_step(
        db, org_id=org_id, step_id=current.id, reason="needs_review",
        ended_at=datetime.now(UTC), result={"rejected": note or "The person said no."},
    )  # fmt: skip
    tool = current.tool_id or "plan"
    await _next(db, session, current, "failed", tool, "needs_review")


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
    await _stop(db, session, current, code, title=current.tool_id or "plan")
