"""The agent loop on a work (ADR 0059, 0095). A session runs one step per task: claim the step, plan (one
model call, its answer stored before anything else), then run its tool call through the authority gate, or
several reads at once, store the outcomes and an event, queue the next step. It may also split its work between agents,
each in a session of its own (``agents``): the last of them to end wakes it. It ends with an answer, at a
limit too: the last step gets no tools and answers with what was found. It stops without one only when nobody can go on (a
refusal, a quota, an outage that lasts), and the person can then take it up again.

Safe to run twice: a step is claimed by moving its state with ``UPDATE … WHERE state = …``; a step
found mid-plan or mid-tool (a crashed worker) is failed, never redone, so no paid call and no effect
happens twice. The session's jobs share one queue lock: never two at once. Rows are locked in one order:
work, session, the sessions of its agents, step."""

import asyncio
import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Self, cast
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.compress import condensing_calls, cut, fit
from recruitai.ai.gateway import (
    Lane,
    LLMGateway,
    Part,
    TextPart,
    generate_retrying_invalid,
)
from recruitai.ai.prompts.language import conversation
from recruitai.ai.prompts.session import FEATURE
from recruitai.ai.routing import with_model
from recruitai.ai.text import (
    addresses,
    known_links,
    locate,
    restore,
    short_addresses,
    swap,
    without_addresses,
)
from recruitai.config import Settings, get_settings
from recruitai.core import inbox, run_events, tool_calls
from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Level
from recruitai.core.db import bind_org
from recruitai.core.errors import AiBlocked, AppError, ValidationFailed
from recruitai.core.storage import Storage
from recruitai.core.tasks import enqueue
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.coach import files, made_files
from recruitai.modules.coach.tools import MAKE
from recruitai.modules.documents import library
from recruitai.modules.identity import service as identity
from recruitai.modules.work import agents, calls, draft, evidence
from recruitai.modules.work import repository as repo
from recruitai.modules.work import todo as todos
from recruitai.modules.work.calls import offered
from recruitai.modules.work.context import (
    ABOUT_CHARS,
    DIGEST_CHARS,
    NOTES_CHARS,
    build_context,
    clip,
    closing,
    skills_block,
    split_window,
    step_line,
)
from recruitai.modules.work.exfil import MAX_ARGS
from recruitai.modules.work.models import SessionStep, WorkMessage, WorkSession

logger = logging.getLogger(__name__)

STEP_TASK = "work:session_step"  # registered by the worker (namespace "work")
STEP_KIND = "work.session_step"
REVIEW_TASK = (
    "work:review_step"  # a reviewer agent decides a waiting step (delegate.py)
)
REVIEW_KIND = "work.review_step"
# ponytail: a flat estimate per model call; real prices per model when ai_calls carries a cost
EUR_PER_AI_USE = 0.02
Limit = Literal["steps", "ai_uses", "minutes", "eur"]
APPROVED_BY = (
    "approved_by"  # in a step's stored plan: the person who approved it (review.py)
)
MAX_ALSO = 3  # reads a step may make beside its first call
# the provider is overloaded: how long the step waits before it asks again (nothing was answered)
BUSY_WAITS_S = (30, 90)
BUSY = "ai_unavailable"
OPEN_ITEMS = (
    "Not sent: these items are still open. Finish each, or mark it skipped and say why."
)
NO_LINKS = "- It rests on the web and links to nothing: put its link after each fact."

__all__ = ["Arg", "Next", "offered", "step"]


MAX_VALUE = 2_000


class Arg(BaseModel):
    name: str = Field(max_length=64)
    value: str = Field(max_length=MAX_VALUE)


class Pick(BaseModel):
    tool: str = Field(max_length=64)
    inputs: list[Arg] = Field(default_factory=list, max_length=10)


class Next(BaseModel):
    """The model's answer for one step (stored on the step with ``schema_version``)."""

    # What the model must always write, empty or not: it left out an ``answer`` it could skip, and
    # said "done" with a file to make and no text to put in it (2026-12-25).
    model_config = ConfigDict(
        json_schema_extra={"required": ["thought", "todo", "done", "tool", "answer"]}
    )

    thought: str = Field(
        "", max_length=1_200
    )  # first: the model reasons before it chooses
    # the items this step adds or changes; the plan is stored with the whole list (``todo.merge``)
    todo: list[todos.TodoItem] = Field(default_factory=list, max_length=20)
    done: bool
    tool: str = Field("", max_length=64)
    inputs: list[Arg] = Field(default_factory=list, max_length=10)
    also: list[Pick] = Field(default_factory=list, max_length=MAX_ALSO)
    answer: str = Field("", max_length=12_000)
    file: Literal["pdf", "docx"] | None = None  # the answer as a file too (ADR 0084)
    notes: str = Field("", max_length=NOTES_CHARS)

    @field_validator("file", mode="before")
    @classmethod
    def _no_file(cls, value: object) -> object:
        return value or None  # a model that writes "" means none

    # too much of these is cut, not a reason to pay for the whole answer again
    @field_validator("also", mode="before")
    @classmethod
    def _few(cls, value: object) -> object:
        return value[:MAX_ALSO] if isinstance(value, list) else value

    @field_validator("notes", mode="before")
    @classmethod
    def _short(cls, value: object) -> object:
        return clip(value, NOTES_CHARS) if isinstance(value, str) else value

    @model_validator(mode="after")
    def _says_something(self) -> Self:
        if self.done and not self.answer.strip():  # asked again, never shown as "…"
            raise ValueError("done without an answer")
        return self


class Last(BaseModel):
    """The model's answer at the last step: no tool to choose any more."""

    thought: str = Field("", max_length=1_200)
    answer: str = Field(min_length=1, max_length=12_000)
    file: Literal["pdf", "docx"] | None = None

    _no_file = field_validator("file", mode="before")(lambda v: v or None)


async def queue(db: AsyncSession, *, org_id: UUID, session_id: UUID, n: int) -> UUID:
    """Step ``n`` and the job that runs it (the caller commits)."""
    await repo.add_step(db, org_id=org_id, session_id=session_id, n=n)
    return await enqueue_step(db, org_id=org_id, session_id=session_id)


async def enqueue_step(
    db: AsyncSession, *, org_id: UUID, session_id: UUID, wait_s: int = 0
) -> UUID:
    """The job that runs the session's current step, now or in ``wait_s`` seconds (the caller commits)."""
    return await enqueue(
        db,
        task=STEP_TASK,
        org_id=org_id,
        kind=STEP_KIND,
        task_kwargs={"org_id": str(org_id), "session_id": str(session_id)},
        lock=f"session:{session_id}",
        schedule_at=datetime.now(UTC) + timedelta(seconds=wait_s) if wait_s else None,
    )


# --- the loop -----------------------------------------------------------------------------------


def limit_reached(
    session: WorkSession, n: int, settings: Settings, now: datetime
) -> Limit | None:
    """The limit that makes step ``n`` the session's last one: it may still answer, not start anything."""
    if n >= (session.step_limit or settings.session_max_steps):
        return "steps"
    # this call and the next
    if spend := over_spend(session.ai_uses + 2, settings, session.step_limit):
        return spend
    minutes = settings.session_max_minutes
    if session.parent_id:
        minutes = max(minutes - agents.KEPT_MINUTES, 1)
    if now - session.started_at >= timedelta(minutes=minutes):
        return "minutes"
    return None


def over_spend(uses: int, settings: Settings, share: int | None = None) -> Limit | None:
    """The AI limit ``uses`` model calls in all would cross: the plan's own, or a tool's. ``share``:
    of an agent that does a part."""
    if uses > min(settings.session_max_ai_uses, share or uses):
        return "ai_uses"
    if uses * EUR_PER_AI_USE > settings.session_max_eur:
        return "eur"
    return None


def calls_left(session: WorkSession, settings: Settings) -> int:
    """The model calls the session may still pay for."""
    uses = min(
        settings.session_max_ai_uses,
        int(settings.session_max_eur / EUR_PER_AI_USE + 1e-9),
        session.step_limit or settings.session_max_ai_uses,
    )
    return uses - session.ai_uses


def steps_left(session: WorkSession, n: int, settings: Settings) -> int:
    """How many steps may follow step ``n``, by the nearest limit of steps or model calls."""
    steps = session.step_limit or settings.session_max_steps
    return max(min(steps - n, calls_left(session, settings) - 1), 0)


def split_room(session: WorkSession, n: int, settings: Settings, paid: bool) -> int:
    """The model calls step ``n`` may hand to agents. ``paid``: its own call is counted already."""
    if session.parent_id or settings.session_max_steps - n < agents.KEPT:
        return 0  # an agent does not split its part; the session keeps steps for the answer
    return calls_left(session, settings) - (not paid)


def _event(
    step: SessionStep, state: str, *, title: str, tool: str | None = None,
    reason: str = "ok", thought: str = "", todo: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:  # fmt: skip
    """A session step's event (sessions have no graph: no node id)."""
    return run_events.step_payload(
        step.id,
        title=title,
        state=state,
        tool=tool,
        reason=reason,
        thought=thought,
        todo=todo,
    )


async def _emit(
    db: AsyncSession, session: WorkSession, kind: str, step: dict[str, Any]
) -> None:
    await run_events.emit(
        db, org_id=session.org_id, run_id=session.id, event_type=kind, step=step,
        kind="session",
    )  # fmt: skip
    if session.parent_id and step["tool_id"]:
        await _progress(db, session)


async def _progress(db: AsyncSession, part: WorkSession) -> SessionStep | None:
    """Show where the agents of ``part``'s step stand, on the session it works for. The step they
    share, or None when that session went on or ended without them."""
    org, lead = part.org_id, cast(UUID, part.parent_id)
    shared = await repo.last_step(db, org_id=org, session_id=lead)
    if (
        shared is None
        or shared.n != part.parent_n
        or shared.state != "acting"
        or await repo.session_status(db, org_id=org, session_id=lead) != "running"
    ):
        return None
    rows = await repo.parts_of(db, org_id=org, parent_id=lead, n=shared.n)
    split = agents.SPLIT.id
    await run_events.emit(
        db, org_id=org, run_id=lead, event_type="step", kind="session",
        step=run_events.step_payload(
            shared.id, title=split, state="running", tool=split, agents=agents.progress(rows)
        ),
    )  # fmt: skip
    return shared


async def _tell(
    db: AsyncSession, session: WorkSession, kind: inbox.Kind, code: str = ""
) -> None:
    """Tell the person in their Assistant conversation (caller's transaction, like a flow run). An
    agent that does a part reports to the session it works for instead."""
    if session.parent_id:
        return
    work = await repo.get_work(db, org_id=session.org_id, work_id=session.work_id)
    name = work.title if work else ""
    params: dict[str, str | int] = (
        {"flow_name": name} if kind == "review_needed" else {"name": name, "code": code}
    )
    await inbox.post(
        db, org_id=session.org_id, user_id=session.user_id, kind=kind, params=params,
        link=f"/work/{session.work_id}",
    )  # fmt: skip


async def stop(
    db: AsyncSession,
    session: WorkSession,
    step: SessionStep,
    reason: str,
    *,
    title: str,
    tool: str | None = None,
    only_from: tuple[str, ...] = ("running",),
    tell: bool = True,
) -> bool:
    """The step failed and the session ends with it, unless it already left ``only_from`` (the
    sweep ended it meanwhile): then nothing changes (False). ``tell``: not when the person did it."""
    org = session.org_id
    await _lock(db, session)
    if only_from == ("running",) and (kept := await _kept_draft(db, session)):
        # it only lacked its second look: better sent as it was than lost
        if step.tool_id == agents.SPLIT.id and step.state == "acting":
            await _end_parts(db, session, step, reason)
        await repo.fail_open_steps(db, org_id=org, session_id=session.id, reason=reason)
        rows = await repo.steps(db, org_id=org, session_id=session.id)
        answer = await _linked(db, session, rows, kept)
        await _deliver(db, session, step, answer, None)
        return True
    if not await repo.set_session(
        db, org_id=org, session_id=session.id, status="failed", reason=reason,
        only_from=only_from,
    ):  # fmt: skip
        await db.rollback()
        return False
    if step.tool_id == agents.SPLIT.id and step.state == "acting":
        await _end_parts(db, session, step, reason)
    for other in await repo.steps(db, org_id=org, session_id=session.id):
        if other.state == "acting" and other.id != step.id:  # reads side by side
            await _emit(
                db, session, "step",
                _event(other, "failed", title=other.tool_id or "", tool=other.tool_id, reason=reason),
            )  # fmt: skip
    await repo.fail_open_steps(db, org_id=org, session_id=session.id, reason=reason)
    await repo.set_step(db, org_id=org, step_id=step.id, state="failed", reason=reason)
    await _emit(
        db, session, "error", _event(step, "failed", title=title, tool=tool, reason=reason)
    )  # fmt: skip
    if tell:
        await _tell(db, session, "run_failed", reason)
    await _rejoin(db, session)
    await db.commit()
    return True


async def step(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    session_id: UUID,
    storage: Storage | None = None,
    lane: Lane | None = None,
) -> bool:
    """Run the session's current step (the task's body). True when the next step is queued.
    ``storage``: where the work's images and PDFs are looked at (none: only their text is read).
    ``lane``: a database session per read, so those of one step run side by side (none: one by one)."""
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    current = await repo.last_step(db, org_id=org_id, session_id=session_id)
    if session is None or current is None or session.status != "running":
        return False
    if current.state == "acting" and current.tool_id == agents.SPLIT.id:
        return False  # its agents are at work: the last one to end goes on from here
    # a worker died mid-call here: fail the step, never pay or act twice
    if current.state in ("planning", "acting"):
        await stop(db, session, current, "timeout", title=current.tool_id or "plan")
        return False
    if (
        current.state == "planned"
    ):  # its answer is stored; approved by the person, maybe
        stored = current.plan or {}
        planned = Next.model_validate(stored)
        if planned.done:
            return await _answer(db, session, current, planned, storage)
        return await _act(
            db, llm, session, current, planned, stored.get(APPROVED_BY), lane
        )
    if current.state != "queued" or not await repo.claim_step(
        db, org_id=org_id, step_id=current.id, before="queued", after="planning"
    ):
        return False  # done already, or another job has it
    await _emit(db, session, "step", _event(current, "running", title="plan"))
    await db.commit()
    plan = await _plan(db, llm, session, current, get_settings(), storage)
    if not isinstance(plan, Next):
        return plan
    if plan.done:
        return await _answer(db, session, current, plan, storage)
    return await _act(db, llm, session, current, plan, None, lane)


async def _readable(db: AsyncSession, session: WorkSession) -> list[WorkMessage]:
    """What was said in this work, without the questions the guardrail blocked: one of them would
    have this session blocked too (ADR 0092)."""
    of = {"org_id": session.org_id, "work_id": session.work_id}
    refused = {
        s.id
        for s in await repo.sessions_of(db, **of, limit=repo.MESSAGES_READ)
        if s.reason == AiBlocked.code
    }
    said = [m for m in await repo.messages(db, **of) if m.session_id not in refused]
    if (
        session.parent_id
    ):  # what the person asked for, and no more: the rest is its task
        return [m for m in said if m.role == "person"][-1:]
    return said


@dataclass(frozen=True)
class Memory:
    """What a session keeps of its past beside the newest steps."""

    recent: list[SessionStep]
    digest: str
    upto: int  # the digest covers the steps up to this one
    notes: str
    calls: int  # model calls it took


async def _memory(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    earlier: list[SessionStep],
    short: dict[str, str],
) -> Memory:
    """The newest steps in full, one digest of those before (kept on a step and extended, not made
    again each time), and the agent's notes: its last ones here, else the work's last session's."""
    plans = [s.plan or {} for s in earlier]
    kept = next((p["digest"] for p in reversed(plans) if p.get("digest")), None) or {}
    digest, upto = str(kept.get("text", "")), int(kept.get("upto", 0))
    old, recent = split_window([s for s in earlier if s.n > upto], short)
    spent = 0
    if old:
        whole = "\n\n".join([digest, *(step_line(s, short) for s in old)]).strip()
        spent = condensing_calls(whole, DIGEST_CHARS)
        digest = await fit(
            llm, whole, budget=DIGEST_CHARS,
            purpose="the first steps of a research session (what it did and found), read by the agent that continues it",
        )  # fmt: skip
        if digest == cut(
            whole, DIGEST_CHARS
        ):  # not condensed (no model): try again next time
            return Memory(recent, digest, 0, await _notes(db, session, plans), spent)
        upto = old[-1].n
    return Memory(recent, digest, upto, await _notes(db, session, plans), spent)


async def _notes(
    db: AsyncSession, session: WorkSession, plans: list[dict[str, Any]]
) -> str:
    if mine := next((str(p["notes"]) for p in reversed(plans) if p.get("notes")), ""):
        return mine
    if session.parent_id:  # it knows its task, not what the work's other sessions noted
        return ""
    return await repo.last_notes(
        db, org_id=session.org_id, work_id=session.work_id, before=session.id,
        not_reason=AiBlocked.code,
    )  # fmt: skip


async def _lock(db: AsyncSession, session: WorkSession) -> str | None:
    """The session's status, its row held until the commit. The session an agent works for comes first:
    a stop of that one ends its agents, in the same order (no deadlock)."""
    org = session.org_id
    if session.parent_id:
        await repo.session_status(
            db, org_id=org, session_id=session.parent_id, lock=True
        )
    return await repo.session_status(db, org_id=org, session_id=session.id, lock=True)


async def _mine(
    db: AsyncSession, session: WorkSession, step: SessionStep, state: str
) -> bool:
    """Whether this job still has the step it works on. Not once the person stopped the session, even if
    they let it go on since: that is another job's step. Holds the session's row until the commit."""
    running = await _lock(db, session)
    now = await repo.step_state(db, org_id=session.org_id, step_id=step.id)
    return running == "running" and now == state


async def _plan(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    settings: Settings,
    storage: Storage | None,
) -> Next | bool:
    """One model call, by the model the person picked. Its answer is stored (state ``planned``)
    before the tool runs. No plan: whether the step is queued again (the provider is busy) or over."""
    org = session.org_id
    said = await _readable(db, session)
    earlier = [
        s
        for s in await repo.steps(db, org_id=org, session_id=session.id)
        if s.n < current.n
    ]
    # the last step a limit allows, or a session that goes round in circles: answer now
    limit = limit_reached(session, current.n, settings, datetime.now(UTC))
    last = limit is not None or sum(s.reason == "repeat" for s in earlier) >= 2
    listed = todos.current(earlier)
    short = short_addresses(
        "\n".join(str((s.result or {}).get("sources", "")) for s in earlier)
    )
    asks = with_model(llm, settings, FEATURE, session.model)
    memory = await _memory(db, llm, session, earlier, short)
    left = 0 if last else steps_left(session, current.n, settings)
    tools = {} if last else await _menu(db, session, current.n, settings, earlier)
    system, parts = await _prompt(
        db, asks, session, said, memory, short, storage, closing(current.n, left),
        tools=tools, todo=listed,
    )  # fmt: skip
    heard = await _heard(db, session)
    await db.commit()  # nothing held open across the model call
    try:
        got = await generate_retrying_invalid(
            asks, schema=Last if last else Next, system=system, parts=parts, feature=FEATURE
        )  # fmt: skip
    except AppError as exc:
        return await _no_plan(db, session, current, exc, memory.calls)
    plan = (
        got
        if isinstance(got, Next)
        else Next(done=True, **got.model_dump(include={"thought", "answer", "file"}))
    )
    _restore(plan, short)
    plan.todo = [] if session.parent_id else todos.merge(listed, plan.todo)
    await repo.set_session(
        db, org_id=org, session_id=session.id, ai_uses=1 + memory.calls
    )  # fmt: skip
    if not await repo.claim_step(  # the sweep failed it meanwhile: the answer is dropped
        db, org_id=org, step_id=current.id, before="planning", after="planned"
    ):
        await db.commit()
        return False
    stored: dict[str, Any] = {"schema_version": 1, **plan.model_dump(), "heard": heard}
    if memory.upto:
        stored["digest"] = {"upto": memory.upto, "text": memory.digest}
    if last:
        stored["last"] = True
    if limit:
        await repo.set_session(db, org_id=org, session_id=session.id, stopped_by=limit)
    await repo.set_step(
        db, org_id=org, step_id=current.id, plan=stored, tool_id=plan.tool or None
    )
    changed = plan.todo != listed
    if (
        plan.thought.strip() or changed
    ):  # the person watches the reasoning and the list as they land, before the tool runs
        await _emit(
            db, session, "step",
            _event(
                current, "running", title=plan.tool or "answer", tool=plan.tool or None,
                thought=plan.thought.strip(),
                todo=[i.model_dump() for i in plan.todo] if changed else None,
            ),
        )  # fmt: skip
    await db.commit()
    return plan


async def _menu(
    db: AsyncSession,
    session: WorkSession,
    n: int,
    settings: Settings,
    earlier: list[SessionStep],
) -> dict[str, registry.Tool]:
    """What step ``n`` may pick. The session itself may split its work while enough items are open and
    enough calls are left."""
    part = session.parent_id is not None
    tools = await offered(db, session.org_id, settings, part=part)
    if (
        (n == 1 or len(todos.still_open(todos.current(earlier))) > 1)
        and sum(s.tool_id == agents.SPLIT.id for s in earlier) < agents.SPLITS
        and agents.share(split_room(session, n, settings, paid=False), 2)
    ):
        tools[agents.SPLIT.id] = agents.SPLIT
    return tools


async def _prompt(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    said: list[WorkMessage],
    memory: Memory,
    short: dict[str, str],
    storage: Storage | None,
    ask: str,
    *,
    tools: dict[str, registry.Tool],
    todo: list[todos.TodoItem],
) -> tuple[str, list[Part]]:
    """The system prompt and the parts of one planning call (``context.build_context``). ``tools``: none at
    the last step."""
    org = session.org_id
    work = await repo.get_work(db, org_id=org, work_id=session.work_id)
    skills, lessons = await helpers.guidance(
        db, org_id=org, agent_id=session.agent_id, work_id=session.work_id
    )
    chosen = await library.scope_items(
        db, org_id=org, ids=(work.scope if work else None) or ()
    )
    mine = next((m.id for m in said if m.session_id == session.id), None)
    every, own = await files.for_turn(
        db, files.Home(org, session.work_id, "work"), file_ids=[], resent=mine
    )
    seen = await files.view(storage, every, own, llm.capabilities(FEATURE))
    names = files.by_message(every)
    own_tools = {calls.READ_SKILL: skills_block(skills)[1], calls.READ_FILE: seen.more}
    extra = [t for t, wanted in own_tools.items() if wanted and tools]
    system, parts = build_context(
        title=work.title if work else "",
        messages=[
            (m.role, files.with_names(m.text, names.get(m.id, []))) for m in said
        ],
        steps=memory.recent,
        short=short,
        digest=memory.digest,
        tools=[*tools.values(), *extra],
        files=seen,
        skills=skills,
        lessons=lessons,
        papers=[f"{p.title or '(untitled)'} ({p.kind})" for p in chosen],
        about=await registry.about(db, org, ABOUT_CHARS),
        notes=memory.notes,
        todo=todos.lines(todo),
        part=session.part,
        ask=ask,
    )
    system = conversation(system, await identity.user_language(db, session.user_id))
    return system, [  # the agent's earlier answers link to them too
        TextPart(swap(p.text, short)) if isinstance(p, TextPart) else p for p in parts
    ]


def _restore(plan: Next, short: dict[str, str]) -> None:
    """The real addresses back in what the model wrote; none in its thought and its notes."""
    plan.answer = restore(plan.answer, short)
    plan.thought = without_addresses(plan.thought)
    plan.notes = registry.visible(without_addresses(plan.notes)).strip()
    for given in [*plan.inputs, *(a for p in plan.also for a in p.inputs)]:
        value = restore(given.value, short)
        # past the field's own limit a stored plan could not be read again
        given.value = (
            value if len(value) <= MAX_VALUE else without_addresses(given.value)
        )


async def _no_plan(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    exc: AppError,
    spent: int,
) -> bool:
    """The model did not answer. An overloaded provider is asked again a little later, twice (it answered
    nothing, so nothing is paid twice); a quota, a refusal or a longer outage ends the session."""
    org, waits = session.org_id, int((current.plan or {}).get("waits", 0))
    mine = await _mine(db, session, current, "planning")
    if spent:  # what the digest cost
        await repo.set_session(db, org_id=org, session_id=session.id, ai_uses=spent)
    if not mine:
        await db.commit()
        return False
    if exc.code != BUSY or waits >= len(BUSY_WAITS_S):
        await stop(db, session, current, exc.code, title="plan")
        return False
    if not await repo.claim_step(
        db, org_id=org, step_id=current.id, before="planning", after="queued"
    ):
        await db.commit()  # ended meanwhile
        return False
    await repo.set_step(db, org_id=org, step_id=current.id, plan={"waits": waits + 1})
    await _emit(
        db, session, "step", _event(current, "running", title="plan", reason="ai_busy")
    )
    await enqueue_step(
        db, org_id=org, session_id=session.id, wait_s=BUSY_WAITS_S[waits]
    )
    await db.commit()
    return True


async def _linked(
    db: AsyncSession, session: WorkSession, steps: Sequence[SessionStep], text: str
) -> str:
    """The answer as it goes out: a link neither this work's messages nor a step ever held is made up,
    so only its words stay."""
    said = await repo.messages(db, org_id=session.org_id, work_id=session.work_id)
    answer = known_links(text, *(m.text for m in said), *_results(steps))
    return registry.visible(answer).strip() or "…"


def _results(steps: Sequence[SessionStep]) -> list[str]:
    """What the tools gave back, as text. A draft is the model's own words, never a source."""
    return [
        str(v)
        for s in steps
        if s.tool_id != draft.CHECK
        for v in (s.result or {}).values()
    ]


async def _heard(db: AsyncSession, session: WorkSession) -> str:
    """The id of the person's newest message."""
    said = await _readable(db, session)
    return next((str(m.id) for m in reversed(said) if m.role == "person"), "")


Held = tuple[Literal["ok", "failed"], str, str, dict[str, str] | None]


async def _held_back(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    steps: list[SessionStep],
) -> Held | None:
    """Why this answer does not go out yet, decided by code, as its step's (state, tool, reason, result):
    the person wrote since it was planned; or, each once and never when only the last step is left, items
    of its to-do list are open, it rests on several sources and nobody read it again (``draft``), or it
    rests on the web and links to nothing. The caller holds the work's row, so no message slips in."""
    stored, org = current.plan or {}, session.org_id
    if stored.get("heard") and await _heard(db, session) != stored["heard"]:
        return "failed", "answer", "new_message", None
    fresh = await repo.get_session(db, org_id=org, session_id=session.id) or session
    now, settings = datetime.now(UTC), get_settings()
    # the next step would be the last one: it could only write the same answer again
    if stored.get("last") or limit_reached(fresh, current.n + 1, settings, now):
        return None
    told = {s.reason for s in steps}
    left = todos.still_open(plan.todo)
    if left and todos.STILL_OPEN not in told:
        note = {"note": f"{OPEN_ITEMS}\n{todos.lines(left)}"}
        return "failed", todos.CHECK, todos.STILL_OPEN, note
    given = addresses(
        "\n".join(str((s.result or {}).get("sources", "")) for s in steps)
    )
    bare = bool(given) and not given & addresses(plan.answer)
    if draft.due(steps):
        said = await repo.messages(db, org_id=org, work_id=session.work_id)
        home = files.Home(org, session.work_id, "work")
        sent = [f.text for f in (await files.for_turn(db, home, file_ids=[]))[0]]
        note = draft.note(
            plan.answer, [*_results(steps), *(m.text for m in said), *sent]
        )
        if bare:
            note["note"] += f"\n{NO_LINKS}"
        return "ok", draft.CHECK, "ok", note
    looked = any(s.tool_id == draft.CHECK for s in steps)
    if bare and not (plan.file or looked or "no_sources" in told):
        return "failed", "answer", "no_sources", None
    return None


async def _kept_draft(db: AsyncSession, session: WorkSession) -> str | None:
    """The newest answer that was held back for a better one, unless the person wrote since. An agent's
    part has none. Holds the work's row then, as every answer; never waits for it (the caller holds the
    session, so the order is the other way round): a message is arriving, so there is something new to answer."""
    if session.parent_id:
        return None
    for s in reversed(
        await repo.steps(db, org_id=session.org_id, session_id=session.id)
    ):
        plan = s.plan or {}
        held = s.tool_id == draft.CHECK or s.reason in (todos.STILL_OPEN, "no_sources")
        if held and plan.get("done"):
            free = await repo.get_work(
                db,
                org_id=session.org_id,
                work_id=session.work_id,
                lock=True,
                wait=False,
            )
            same = plan.get("heard", "") in ("", await _heard(db, session))
            return str(plan["answer"]) if free and same else None
    return None


async def _answer(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    storage: Storage | None,
) -> bool:
    """The session ends with its answer, and the file made from it if the person asked for one. A file that
    cannot be made is a failed step: the model reads why and answers again (True: one more step)."""
    org = session.org_id
    # the lock ``service.post_message`` takes: a message lands before this answer or after it
    await repo.get_work(db, org_id=org, work_id=session.work_id, lock=True)
    if not await _mine(db, session, current, "planned"):
        await db.commit()
        return False
    steps = await repo.steps(db, org_id=org, session_id=session.id)
    if session.parent_id:
        return await _report(db, session, current, plan, steps)
    if held := await _held_back(db, session, current, plan, steps):
        state, tool, reason, result = held
        await repo.set_step(
            db, org_id=org, step_id=current.id, state=state, reason=reason, result=result,
            tool_id=None if tool == "answer" else tool,
        )  # fmt: skip
        return await next_step(db, session, current, state, tool, reason)
    answer = await _linked(db, session, steps, plan.answer)
    home = files.Home(org, session.work_id, "work")
    made = None
    if plan.file and storage:
        work = await repo.get_work(db, org_id=org, work_id=session.work_id)
        heading = re.search(r"^#\s+(.+)$", answer, re.MULTILINE)
        title = heading[1] if heading else work.title if work else ""
        try:
            made = await made_files.keep(
                db,
                storage,
                home,
                answer,
                plan.file,
                commit=False,
                title=title.replace("*", ""),
            )
        except ValidationFailed as exc:
            if (current.plan or {}).get("last"):  # no step left: the text goes alone
                logger.info("file not made", extra={"code": exc.code})
                return await _deliver(db, session, current, answer, None)
            await repo.set_step(
                db, org_id=org, step_id=current.id, state="failed", reason=exc.code,
                tool_id=MAKE,
            )  # fmt: skip
            return await next_step(db, session, current, "failed", MAKE, exc.code)
    return await _deliver(db, session, current, answer, made.id if made else None)


async def _deliver(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    answer: str,
    made: UUID | None,
) -> bool:
    """The answer stored as the agent's message, and the session done."""
    org = session.org_id
    if not await repo.set_session(
        db, org_id=org, session_id=session.id, status="done", reason="ok",
        only_from=("running",),
    ):  # fmt: skip
        await db.rollback()  # the sweep ended it meanwhile
        return False
    message = await repo.add_message(
        db, org_id=org, work_id=session.work_id, session_id=session.id, role="agent",
        text=answer,
    )  # fmt: skip
    if made is not None:
        home = files.Home(org, session.work_id, "work")
        await files.attach(db, home, file_ids=[made], message_id=message.id)
    await repo.set_step(db, org_id=org, step_id=current.id, state="ok", reason="ok")
    read, claims = await repo.step_proofs(
        db, org_id=org, step_ids=[s.id for s in await repo.steps(db, org_id=org, session_id=session.id)]
    )  # fmt: skip
    if (
        read
        and not claims
        and not any(e.url in answer if e.url else locate(e.quote, answer) for e in read)
    ):
        # sources were read, no claim kept, the answer cites none: kept, marked "not checked"
        await evidence.check_claim(
            db, evidence.Owner(org, step_id=current.id), answer, []
        )
    await _emit(db, session, "done", _event(current, "ok", title="answer"))
    await _tell(db, session, "run_done")
    await db.commit()
    return False


async def _level(db: AsyncSession, session: WorkSession) -> Level:
    """The agent's level now (lowering it takes effect at the next step); no agent = level 3."""
    if session.agent_id is None:
        return 3
    agent = await helpers.get_agent(
        db, org_id=session.org_id, agent_id=session.agent_id
    )
    return cast(Level, agent.level)


async def _where(db: AsyncSession, session: WorkSession) -> calls.Where:
    work = await repo.get_work(db, org_id=session.org_id, work_id=session.work_id)
    scope = tuple(work.scope or ()) if work else ()
    return calls.Where(
        session.org_id, session.user_id, session.work_id, session.id, session.agent_id, scope
    )  # fmt: skip


async def _act(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    approver: str | None = None,
    lane: Lane | None = None,
) -> bool:
    """Run the planned step's tool: as the session's person once a reviewer approved it
    (``via="confirm"``, see ``review.approve``), else as the session's agent. The person's Google
    connection, cap and permissions decide, never the approver's: who approved stays on the step
    (``APPROVED_BY``)."""
    org = session.org_id
    if not await _mine(db, session, current, "planned") or not await repo.claim_step(
        db, org_id=org, step_id=current.id, before="planned", after="acting"
    ):
        await db.commit()
        return False
    if approver:
        actor = tool_calls.person_actor(org, session.user_id, "confirm")
        return await _run_one(db, llm, session, current, plan, actor)
    level = await _level(db, session)
    actor = Actor(org, session.user_id, "owner", "session", session.agent_id, level)
    first = await _find(db, session, plan.tool)
    if plan.also and first and first is not agents.SPLIT and first.effect == "read":
        return await _run_several(db, llm, session, current, plan, actor, lane)
    return await _run_one(db, llm, session, current, plan, actor)


async def _find(
    db: AsyncSession, session: WorkSession, id: str
) -> registry.Tool | None:
    """The tool the session's model named, or None when it is not one it may call."""
    part = session.parent_id is not None
    if id == agents.SPLIT.id and not part:
        return agents.SPLIT
    return await calls.find(db, session.org_id, id, part=part)


async def _refusal(
    db: AsyncSession, session: WorkSession, tool: registry.Tool | None, asked: dict[str, str],
    earlier: list[SessionStep], used: int,
) -> str | None:  # fmt: skip
    """Why a call does not run, for the model to read; None when it may."""
    if tool is None:
        return "not_configured"  # not a tool it was offered
    if calls.repeated(tool.id, asked, earlier):
        return (
            "repeat"  # the second time, the session's next step is its last (``_plan``)
        )
    # what the tool costs, and one more call to answer with
    if tool.ai_uses and over_spend(
        used + tool.ai_uses + 1, get_settings(), session.step_limit
    ):
        return "cap_reached"
    return None


async def _must_ask(
    db: AsyncSession, session: WorkSession, tool: registry.Tool, values: dict[str, str],
    earlier: list[SessionStep],
) -> bool:  # fmt: skip
    said = await repo.messages(db, org_id=session.org_id, work_id=session.work_id)
    home = files.Home(session.org_id, session.work_id, "work")
    sent, _ = await files.for_turn(db, home, file_ids=[])
    if (
        session.parent_id
    ):  # its task may send it to a page the session it works for found
        above = await repo.steps(
            db, org_id=session.org_id, session_id=session.parent_id
        )
        earlier = [*above, *earlier]
    return calls.must_ask(
        tool, values, said, earlier, session_id=session.id, files=bool(sent)
    )


def _cut_short(tool: registry.Tool, earlier: list[SessionStep]) -> bool:
    """A write of this tool was cut in the middle earlier (stopped, a killed worker): nobody knows
    whether it happened, so the person looks before another one."""
    return tool.effect != "read" and any(
        s.tool_id == tool.id and s.reason in ("stopped", "timeout", "session_failed")
        for s in earlier
    )


def _values(tool: registry.Tool, inputs: list[Arg]) -> dict[str, str]:
    names = {n for n, _ in tool.inputs}
    return {a.name: a.value for a in inputs if a.name in names}


async def _run_one(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    actor: Actor,
) -> bool:
    """The step's one tool call (claimed ``acting`` by the caller). It may wait for the person; a failure is
    shown to the model at the next step; a refusal or a quota ends the session."""
    org, sid = session.org_id, session.id
    earlier = [
        s for s in await repo.steps(db, org_id=org, session_id=sid) if s.n < current.n
    ]
    tool = await _find(db, session, plan.tool)
    asked = {a.name: a.value for a in plan.inputs}
    fresh = await repo.get_session(db, org_id=org, session_id=sid)
    used = fresh.ai_uses if fresh else session.ai_uses
    refused = await _refusal(db, session, tool, asked, earlier, used)
    if tool is None or refused:
        why = refused or "not_configured"
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason=why
        )
        return await next_step(db, session, current, "failed", plan.tool, why)
    values = _values(tool, plan.inputs)
    if tool is agents.SPLIT:
        return await _split(db, session, current, values)
    if actor.via == "session" and (
        _cut_short(tool, earlier) or await _must_ask(db, session, tool, values, earlier)
    ):
        # a person looks before it goes out
        return await _wait(db, session, current, tool.id)
    await _emit(
        db, session, "step", _event(current, "running", title=tool.id, tool=tool.id)
    )
    where = await _where(db, session)
    await db.commit()  # the claim and the event are visible before the tool runs
    out = await calls.run(db, llm, where, tool, values, step_id=current.id, actor=actor)
    # read again: a tool that broke rolled everything back
    session = await repo.get_session(db, org_id=org, session_id=sid) or session
    if not await _mine(db, session, current, "acting"):
        await repo.set_session(db, org_id=org, session_id=sid, ai_uses=out.ai_uses)
        await db.commit()
        return False
    if out.state == "waits":
        boss = await helpers.reviewer_of(
            db, org_id=org, agent_id=session.agent_id, tool=tool
        )
        return await _wait(db, session, current, tool.id, by_agent=boss is not None)
    if out.state == "ends":
        await stop(db, session, current, out.reason, title=tool.id, tool=tool.id)
        return False
    await _keep(db, session, current.id, out)
    return await next_step(db, session, current, out.state, tool.id, out.reason)


async def _keep(
    db: AsyncSession, session: WorkSession, step_id: UUID, out: calls.Outcome
) -> None:
    """A call's outcome on its step, and what it cost on the session (the caller commits)."""
    org = session.org_id
    await repo.set_step(
        db, org_id=org, step_id=step_id, state=out.state, reason=out.reason, result=out.result
    )  # fmt: skip
    await repo.set_session(db, org_id=org, session_id=session.id, ai_uses=out.ai_uses)


async def _run_several(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    actor: Actor,
    lane: Lane | None,
) -> bool:
    """Several reads the model asked for at once: each a step of its own, through the same gate, side by
    side when there is a ``lane``. Only reads, and none that waits for the person: such a call is handed
    back to be asked alone (``ask_alone``)."""
    org, settings = session.org_id, get_settings()
    before = await repo.steps(db, org_id=org, session_id=session.id)
    earlier = [s for s in before if s.n < current.n]
    fresh = await repo.get_session(db, org_id=org, session_id=session.id)
    used = fresh.ai_uses if fresh else session.ai_uses
    most = session.step_limit or settings.session_max_steps
    room = most - current.n - 1  # one step stays for the answer
    picks = [Pick(tool=plan.tool, inputs=plan.inputs), *plan.also[: max(room, 0)]]
    where = await _where(db, session)
    todo: list[tuple[SessionStep, registry.Tool, dict[str, str]]] = []
    asked_now: list[tuple[str, dict[str, str]]] = []
    row, sent_out = current, 0
    if not await _mine(
        db, session, current, "acting"
    ):  # and no stop until the rows exist
        await db.commit()
        return False
    for i, pick in enumerate(picks):
        asked = {a.name: a.value for a in pick.inputs}
        if (pick.tool, asked) in asked_now:
            continue
        asked_now.append((pick.tool, asked))
        if i:
            row = await repo.add_step(
                db, org_id=org, session_id=session.id, n=row.n + 1, state="acting",
                tool_id=pick.tool, plan={"schema_version": 1, "done": False, **pick.model_dump()},
            )  # fmt: skip
        tool = await _find(db, session, pick.tool)
        why = await _refusal(db, session, tool, asked, earlier, used)
        values = _values(tool, pick.inputs) if tool else {}
        if tool and registry.org_prefix(tool.id):
            sent_out += sum(len(v) for v in values.values())
        if tool and not why and (
            tool is agents.SPLIT
            or tool.effect != "read"
            or sent_out > MAX_ARGS  # what goes to outside servers, all together
            or await _must_ask(db, session, tool, values, earlier)
        ):  # fmt: skip
            why = "ask_alone"
        if why or tool is None:
            why = why or "not_configured"
            await repo.set_step(
                db, org_id=org, step_id=row.id, state="failed", reason=why
            )
            await _emit(
                db, session, "step", _event(row, "failed", title=pick.tool, tool=pick.tool, reason=why)
            )  # fmt: skip
            continue
        used += tool.ai_uses
        todo.append((row, tool, values))
        await _emit(
            db, session, "step", _event(row, "running", title=tool.id, tool=tool.id)
        )
    await db.commit()  # the claims and the events are visible before the tools run
    ids = [(r.id, t) for r, t, _ in todo]  # a tool that breaks makes the rows stale
    last_id = row.id
    outs = await _side_by_side(db, llm, where, todo, actor, lane)
    return await _after_several(db, where, last_id, ids, outs)


async def _side_by_side(
    db: AsyncSession,
    llm: LLMGateway,
    where: calls.Where,
    todo: list[tuple[SessionStep, registry.Tool, dict[str, str]]],
    actor: Actor,
    lane: Lane | None,
) -> list[calls.Outcome]:
    jobs = [(row.id, tool, values) for row, tool, values in todo]

    async def one(
        id: UUID, tool: registry.Tool, values: dict[str, str]
    ) -> calls.Outcome:
        if lane is None:
            return await calls.run(
                db, llm, where, tool, values, step_id=id, actor=actor
            )
        async with lane() as (own, model):
            out = await calls.run(
                own, model, where, tool, values, step_id=id, actor=actor
            )
            await own.commit()  # the quotes it kept
            return out

    if lane is None:
        return [await one(*job) for job in jobs]
    return list(await asyncio.gather(*(one(*job) for job in jobs)))


async def _after_several(
    db: AsyncSession,
    where: calls.Where,
    last_id: UUID,
    ids: list[tuple[UUID, registry.Tool]],
    outs: list[calls.Outcome],
) -> bool:
    """Every outcome stored, then the next step after the newest; or the session's end, when one of
    the calls says nobody can go on."""
    org, sid = where.org_id, where.session_id
    await bind_org(db, org)
    session = await repo.get_session(db, org_id=org, session_id=sid)
    rows = {s.id: s for s in await repo.steps(db, org_id=org, session_id=sid)}
    if session is None or not rows:
        return False  # deleted meanwhile
    if ids and not await _mine(db, session, rows[ids[0][0]], "acting"):
        spent = sum(o.ai_uses for o in outs)
        await repo.set_session(db, org_id=org, session_id=sid, ai_uses=spent)
        await db.commit()
        return False
    ended = None
    for (id, tool), out in zip(ids, outs, strict=True):
        if out.state == "waits":  # the gate wants the person: asked again on its own
            out = calls.Outcome("failed", "ask_alone", None, out.ai_uses)
        if out.state == "ends":
            ended = ended or (rows[id], tool, out.reason)
            continue
        await _keep(db, session, id, out)
        if id != last_id:  # the last one's event goes with the next step
            await _emit(
                db, session, "step",
                _event(rows[id], out.state, title=tool.id, tool=tool.id, reason=out.reason),
            )  # fmt: skip
    if ended:
        step_, tool, reason = ended
        await stop(db, session, step_, reason, title=tool.id, tool=tool.id)
        return False
    last = rows[last_id]
    await db.refresh(last)
    return await next_step(
        db, session, last, last.state, last.tool_id or "", last.reason or "ok"
    )


async def next_step(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    state: str,
    tool: str,
    reason: str,
) -> bool:
    """The step's outcome event and the next step with its job, in one commit. A session the
    sweep ended meanwhile keeps the step's outcome and goes no further."""
    org = session.org_id
    newest = await repo.last_step(db, org_id=org, session_id=session.id)
    if (
        await repo.session_status(db, org_id=org, session_id=session.id, lock=True)
        != "running"
        # stopped and taken up again while this step's tool still ran: that one goes on
        or (newest is not None and newest.n > current.n)
    ):
        await db.commit()
        return False
    await _emit(
        db, session, "step", _event(current, state, title=tool, tool=tool, reason=reason)
    )  # fmt: skip
    await queue(db, org_id=session.org_id, session_id=session.id, n=current.n + 1)
    await db.commit()
    return True


async def tell_review(db: AsyncSession, session: WorkSession) -> None:
    """The step waits for the person (the caller commits)."""
    await _tell(db, session, "review_needed")


async def _wait(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    tool: str,
    by_agent: bool = False,
) -> bool:
    """The step waits for a review. With ``by_agent`` the reviewer agent decides first and the
    person is told only if it hands the step over (``delegate``). An agent that does a part never
    waits: it goes on another way (True)."""
    org = session.org_id
    if session.parent_id:
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason="needs_review"
        )
        return await next_step(db, session, current, "failed", tool, "needs_review")
    if not await repo.set_session(
        db, org_id=org, session_id=session.id, status="waiting", reason="needs_review",
        only_from=("running",),
    ):  # fmt: skip
        await db.rollback()  # the sweep ended it meanwhile
        return False
    await repo.set_step(  # ended_at: when the wait began (the clock stops, see ``approve``)
        db, org_id=org, step_id=current.id, state="waiting", reason="needs_review",
        ended_at=datetime.now(UTC),
    )  # fmt: skip
    review = _event(current, "waiting", title=tool, tool=tool, reason="needs_review")
    await _emit(db, session, "review", review)
    if by_agent:
        await enqueue(
            db, task=REVIEW_TASK, org_id=org, kind=REVIEW_KIND,
            task_kwargs={"org_id": str(org), "session_id": str(session.id)},
            lock=f"session:{session.id}",
        )  # fmt: skip
    else:
        await _tell(db, session, "review_needed")
    await db.commit()
    return False


# --- agents that share a step -------------------------------------------------------------------


async def _split(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    values: dict[str, str],
) -> bool:
    """The step's items go to agents, each a session with its first step queued. The step stays
    ``acting`` until the last of them ends (``_rejoin``)."""
    org = session.org_id
    earlier = await repo.steps(db, org_id=org, session_id=session.id)
    said = await repo.messages(db, org_id=org, work_id=session.work_id)
    # an address nobody gave would come back in a report as one that was found
    seen = [*_results(earlier), *(m.text for m in said)]
    tasks = agents.tasks({k: known_links(v, *seen) for k, v in values.items()})
    fresh = await repo.get_session(db, org_id=org, session_id=session.id) or session
    settings = get_settings()
    before = sum(
        e.tool_id == agents.SPLIT.id and e.n < current.n and e.state == "ok"
        for e in earlier
    )
    room = split_room(fresh, current.n, settings, paid=True)
    while len(tasks) > 2 and not agents.share(room, len(tasks)):
        tasks = tasks[:-1]  # its item stays open on the list
    limit = agents.share(room, len(tasks)) if len(tasks) > 1 else 0
    if not limit or before >= agents.SPLITS:
        why = "invalid_inputs" if len(tasks) < 2 else "cap_reached"
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason=why
        )
        return await next_step(db, session, current, "failed", agents.SPLIT.id, why)
    for task in tasks:
        part = await repo.add_session(
            db, org_id=org, work_id=session.work_id, user_id=session.user_id,
            agent_id=session.agent_id, model=session.model, parent_id=session.id,
            parent_n=current.n, part=task, step_limit=limit, started_at=session.started_at,
        )  # fmt: skip
        await queue(db, org_id=org, session_id=part.id, n=1)
    await _progress(db, part)
    await db.commit()
    return False


async def _report(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    steps: list[SessionStep],
) -> bool:
    """An agent's part is done: its report is kept on its last step, for the session it works for (the
    caller holds both sessions)."""
    org = session.org_id
    text = known_links(plan.answer, session.part or "", *_results(steps))
    await repo.set_session(
        db, org_id=org, session_id=session.id, status="done", reason="ok"
    )
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="ok", reason="ok",
        result={"report": registry.visible(text).strip() or "…"},
    )  # fmt: skip
    await _emit(db, session, "done", _event(current, "ok", title="answer"))
    await _rejoin(db, session)
    await db.commit()
    return False


async def _end_parts(
    db: AsyncSession, session: WorkSession, step: SessionStep, reason: str
) -> None:
    """The session ends while its agents work: they end too, and what they used is counted (the caller
    commits and holds the session)."""
    org = session.org_id
    rows = await repo.parts_of(db, org_id=org, parent_id=session.id, n=step.n)
    for part, last in rows:
        if part.status != "running" or not await repo.set_session(
            db, org_id=org, session_id=part.id, status="failed", reason=reason,
            only_from=("running",),
        ):  # fmt: skip
            continue
        await repo.fail_open_steps(db, org_id=org, session_id=part.id, reason=reason)
        if last is not None:
            await run_events.emit(
                db, org_id=org, run_id=part.id, event_type="error", kind="session",
                step=_event(last, "failed", title=last.tool_id or "plan", tool=last.tool_id, reason=reason),
            )  # fmt: skip
    await repo.set_session(
        db, org_id=org, session_id=session.id, ai_uses=sum(p.ai_uses for p, _ in rows)
    )


async def _rejoin(db: AsyncSession, part: WorkSession) -> None:
    """An agent ended, well or not (the caller commits, and holds the session it works for). The last one hands every report to the
    session they work for, which goes on with its next step."""
    if part.parent_id is None:
        return
    org = part.org_id
    shared = await _progress(db, part)
    if shared is None:
        return
    rows = await repo.parts_of(db, org_id=org, parent_id=part.parent_id, n=shared.n)
    if any(s.status == "running" for s, _ in rows):
        return
    done = []
    for s, last in rows:
        steps = await repo.steps(db, org_id=org, session_id=s.id)
        sources = [str((x.result or {}).get("sources", "")) for x in steps]
        report = (last.result or {}).get("report") if last else None
        done.append((s.part or "", report, "\n".join(filter(None, sources))))
    ok = any(report is not None for _, report, _ in done)
    state, reason = ("ok", "ok") if ok else ("failed", agents.LOST)
    await repo.set_step(
        db, org_id=org, step_id=shared.id, state=state, reason=reason,
        result=agents.reports(done),
    )  # fmt: skip
    await repo.set_session(
        db, org_id=org, session_id=part.parent_id, ai_uses=sum(s.ai_uses for s, _ in rows)
    )  # fmt: skip
    lead = await repo.get_session(db, org_id=org, session_id=part.parent_id)
    if lead is not None:
        await next_step(db, lead, shared, state, agents.SPLIT.id, reason)
