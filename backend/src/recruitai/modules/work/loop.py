"""The agent loop on a work. A session runs one step per task: claim the step, check the
limits, plan (one model call, its answer stored before anything else), then **one** tool call through
the authority gate, store the outcome and an event, queue the next step. It stops on an answer, a
step that needs the person (``waiting``), a refusal or a limit.

Safe to run twice: a step is claimed by moving its state with ``UPDATE … WHERE state = …``; a step
found mid-plan or mid-tool (a crashed worker) is failed, never redone, so no paid call and no effect
happens twice. The session's jobs share one queue lock: never two at once."""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Self, cast
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.compress import fit
from recruitai.ai.gateway import (
    BackendCapabilities,
    LLMGateway,
    TextPart,
    generate_retrying_invalid,
)
from recruitai.ai.prompts.language import conversation
from recruitai.ai.prompts.session import FEATURE
from recruitai.ai.routing import with_model
from recruitai.ai.text import (
    addresses,
    compact_json,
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
from recruitai.core.authority import Actor, Level, NeedsReview, Reason
from recruitai.core.db import bind_org
from recruitai.core.errors import AiBlocked, AppError, ValidationFailed
from recruitai.core.http_fetch import links_text
from recruitai.core.storage import Storage
from recruitai.core.tasks import enqueue
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.coach import files, made_files
from recruitai.modules.coach.tools import MAKE
from recruitai.modules.documents import library
from recruitai.modules.identity import service as identity
from recruitai.modules.work import agents, draft, evidence, exfil
from recruitai.modules.work import repository as repo
from recruitai.modules.work import todo as todos
from recruitai.modules.work.context import (
    ABOUT_CHARS,
    DIGEST_CHARS,
    RESULT_CHARS,
    build_context,
    split_window,
    step_line,
)
from recruitai.modules.work.models import SessionStep, WorkMessage, WorkSession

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


# the rest of a long file of the work: offered when some text is not in view, run here (not a tool of
# the registry: it reads this work's own files only)
READ_FILE = registry.Tool(
    id=files.READ, pack="core", inputs=(("file", True), ("part", False), ("find", False)),
    outputs=("text",),
    description="Read more of the text of a file the person sent (file: its key, like f1): one part "
    "of it (a number from 1), or the passages around some words (find).",
)  # fmt: skip


MAX_VALUE = 2_000


class Arg(BaseModel):
    name: str = Field(max_length=64)
    value: str = Field(max_length=MAX_VALUE)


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
    answer: str = Field("", max_length=12_000)
    file: Literal["pdf", "docx"] | None = None  # the answer as a file too (ADR 0084)

    @field_validator("file", mode="before")
    @classmethod
    def _no_file(cls, value: object) -> object:
        return value or None  # a model that writes "" means none

    @model_validator(mode="after")
    def _says_something(self) -> Self:
        if self.done and not self.answer.strip():  # asked again, never shown as "…"
            raise ValueError("done without an answer")
        return self


async def queue(db: AsyncSession, *, org_id: UUID, session_id: UUID, n: int) -> UUID:
    """Step ``n`` and the job that runs it (the caller commits)."""
    await repo.add_step(db, org_id=org_id, session_id=session_id, n=n)
    return await enqueue_step(db, org_id=org_id, session_id=session_id)


async def enqueue_step(db: AsyncSession, *, org_id: UUID, session_id: UUID) -> UUID:
    """The job that runs the session's current step (the caller commits)."""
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
    if n > (session.step_limit or settings.session_max_steps):
        return "cap_reached", "steps"
    if spend := over_spend(session.ai_uses + 1, settings, session.step_limit):
        return "cap_reached", spend
    minutes = settings.session_max_minutes
    if session.parent_id:
        minutes = max(minutes - agents.KEPT_MINUTES, 1)
    if now - session.started_at >= timedelta(minutes=minutes):
        return "timeout", "minutes"
    return None


def steps_left(session: WorkSession, n: int, settings: Settings) -> int:
    """How many steps the session may still run, step ``n`` included, by the tightest limit (a
    tool's own AI uses can make it fewer)."""
    steps = session.step_limit or settings.session_max_steps
    return max(min(steps - n + 1, calls_left(session, settings)), 1)


def calls_left(session: WorkSession, settings: Settings) -> int:
    """The model calls the session may still pay for."""
    uses = min(
        settings.session_max_ai_uses,
        int(settings.session_max_eur / EUR_PER_AI_USE + 1e-9),
        session.step_limit or settings.session_max_ai_uses,
    )
    return uses - session.ai_uses


def over_spend(uses: int, settings: Settings, share: int | None = None) -> Limit | None:
    """The AI limit ``uses`` model calls in all would cross: the plan's own, or a tool's. ``share``:
    of an agent that does a part."""
    if uses > min(settings.session_max_ai_uses, share or uses):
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


def split_room(session: WorkSession, n: int, settings: Settings, paid: bool) -> int:
    """The model calls step ``n`` may hand to agents. ``paid``: its own call is counted already."""
    if session.parent_id or settings.session_max_steps - n < agents.KEPT:
        return 0  # an agent does not split its part; the session keeps steps for the answer
    return calls_left(session, settings) - (not paid)


async def _menu(
    db: AsyncSession,
    session: WorkSession,
    n: int,
    settings: Settings,
    listed: list[todos.TodoItem],
) -> list[registry.Tool]:
    """What step ``n`` may pick. An agent that does a part only reads, and cheaply; the session itself
    may split its work while enough items are open and enough calls are left."""
    tools = await _runnable(db, session, settings)
    earlier = await repo.steps(db, org_id=session.org_id, session_id=session.id)
    if (
        (n == 1 or len(todos.still_open(listed)) > 1)
        and sum(s.tool_id == agents.SPLIT.id for s in earlier) < agents.SPLITS
        and agents.share(split_room(session, n, settings, paid=False), 2)
    ):
        return [*tools.values(), agents.SPLIT]
    return list(tools.values())


async def _runnable(
    db: AsyncSession, session: WorkSession, settings: Settings
) -> dict[str, registry.Tool]:
    tools = await offered(db, session.org_id, settings)
    if session.parent_id:
        return {i: t for i, t in tools.items() if t.effect == "read" and t.ai_uses < 3}
    return tools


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
    of = {"org_id": part.org_id, "session_id": cast(UUID, part.parent_id)}
    shared = await repo.last_step(db, **of)
    if (
        shared is None
        or shared.n != part.parent_n
        or shared.state != "acting"
        or await repo.session_status(db, **of) != "running"
    ):
        return None
    rows = await repo.parts_of(
        db, org_id=part.org_id, parent_id=of["session_id"], n=shared.n
    )
    split = agents.SPLIT.id
    await run_events.emit(
        db, org_id=part.org_id, run_id=of["session_id"], event_type="step", kind="session",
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
    limit: Limit | None = None,
    only_from: tuple[str, ...] = ("running",),
) -> None:
    """The step failed and the session ends with it, unless it already left ``only_from`` (the
    sweep ended it meanwhile): then nothing changes."""
    org = session.org_id
    if only_from == ("running",) and (kept := await _draft(db, session)):
        # it only lacked its second look: better sent as it was than lost
        await _answer(db, session, step, kept, None)
        return
    if not await repo.set_session(
        db, org_id=org, session_id=session.id, status="failed", reason=reason,
        stopped_by=limit, only_from=only_from,
    ):  # fmt: skip
        await db.rollback()
        return
    await repo.set_step(db, org_id=org, step_id=step.id, state="failed", reason=reason)
    await _emit(
        db, session, "error", _event(step, "failed", title=title, tool=tool, reason=reason)
    )  # fmt: skip
    await _tell(db, session, "run_failed", reason)
    await _rejoin(db, session)
    await db.commit()


async def step(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    session_id: UUID,
    storage: Storage | None = None,
) -> bool:
    """Run the session's current step (the task's body). True when the next step is queued.
    ``storage``: where the work's images and PDFs are looked at (none: only their text is read)."""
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
        return await _act(db, llm, session, current, planned, stored.get(APPROVED_BY))
    if current.state != "queued" or not await repo.claim_step(
        db, org_id=org_id, step_id=current.id, before="queued", after="planning"
    ):
        return False  # done already, or another job has it
    settings = get_settings()
    if crossed := over_limit(session, current.n, settings, datetime.now(UTC)):
        await stop(db, session, current, crossed[0], title="plan", limit=crossed[1])
        return False
    await _emit(db, session, "step", _event(current, "running", title="plan"))
    await db.commit()
    plan = await _plan(db, llm, session, current, settings, storage)
    if plan is None:
        return False
    if plan.done:
        return await _answer(db, session, current, plan, storage)
    return await _act(db, llm, session, current, plan)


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


async def _plan(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    current: SessionStep,
    settings: Settings,
    storage: Storage | None,
) -> Next | None:
    """One model call, by the model the person picked. Its answer is stored (state ``planned``)
    before the tool runs."""
    org = session.org_id
    work = await repo.get_work(db, org_id=org, work_id=session.work_id)
    said = await _readable(db, session)
    earlier = await repo.steps(db, org_id=org, session_id=session.id)
    skills, lessons = await helpers.guidance(
        db, org_id=org, agent_id=session.agent_id, work_id=session.work_id
    )
    short = short_addresses(
        "\n".join(str((s.result or {}).get("sources", "")) for s in earlier)
    )
    old, recent = split_window([s for s in earlier if s.n < current.n], short)
    digest = (
        await fit(
            llm, "\n\n".join(step_line(s, short) for s in old), budget=DIGEST_CHARS,
            purpose="the first steps of a research session (what it did and found), read by the agent that continues it",
        )
        if old
        else ""
    )  # fmt: skip
    chosen = await library.scope_items(
        db, org_id=org, ids=(work.scope if work else None) or ()
    )
    llm = with_model(llm, settings, FEATURE, session.model)
    mine = next((m.id for m in said if m.session_id == session.id), None)
    every, own = await files.for_turn(
        db, files.Home(org, session.work_id, "work"), file_ids=[], resent=mine
    )
    seen = await files.view(storage, every, own, llm.capabilities(FEATURE))
    names = files.by_message(every)
    listed = todos.current(earlier)
    tools = await _menu(db, session, current.n, settings, listed)
    system, parts = build_context(
        title=work.title if work else "",
        messages=[
            (m.role, files.with_names(m.text, names.get(m.id, []))) for m in said
        ],
        steps=recent,
        short=short,
        digest=digest,
        tools=[*tools, READ_FILE] if seen.more else tools,
        files=seen,
        skills=skills,
        lessons=lessons,
        papers=[f"{p.title or '(untitled)'} ({p.kind})" for p in chosen],
        about=await registry.about(db, org, ABOUT_CHARS),
        todo=todos.lines(listed),
        part=session.part,
        left=steps_left(session, current.n, settings),
    )
    system = conversation(system, await identity.user_language(db, session.user_id))
    await db.commit()  # nothing held open across the model call
    parts = [  # the agent's earlier answers link to them too
        TextPart(swap(p.text, short)) if isinstance(p, TextPart) else p for p in parts
    ]
    try:
        plan = await generate_retrying_invalid(
            llm, schema=Next, system=system, parts=parts, feature=FEATURE
        )
        plan.answer = restore(plan.answer, short)
        plan.thought = without_addresses(plan.thought)
        plan.todo = [] if session.part else todos.merge(listed, plan.todo)
        for given in plan.inputs:
            value = restore(given.value, short)
            # past the field's own limit a stored plan could not be read again
            given.value = (
                value if len(value) <= MAX_VALUE else without_addresses(given.value)
            )
    except AppError as exc:  # quota, outage: the session ends, the call is not retried
        await stop(db, session, current, exc.code, title="plan")
        return None
    return await _keep_plan(db, session, current, plan, changed=plan.todo != listed)


async def _keep_plan(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    *,
    changed: bool,
) -> Next | None:
    """The model's answer stored and shown (None: the sweep failed the step meanwhile).
    ``changed``: this step moved the to-do list on."""
    org = session.org_id
    await repo.set_session(db, org_id=org, session_id=session.id, ai_uses=1)
    if not await repo.claim_step(  # the sweep failed it meanwhile: the answer is dropped
        db, org_id=org, step_id=current.id, before="planning", after="planned"
    ):
        await db.commit()
        return None
    await repo.set_step(
        db, org_id=org, step_id=current.id,
        plan={"schema_version": 1, **plan.model_dump()}, tool_id=plan.tool or None,
    )  # fmt: skip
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


async def _answer(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    plan: Next,
    storage: Storage | None,
) -> bool:
    """The session ends with its answer, and the file made from it if the person asked for one. A file that
    cannot be made is a failed step: the model reads why and answers again (True: one more step)."""
    if session.parent_id:
        return await _report(db, session, current, plan)
    org = session.org_id
    if await _unfinished(db, session, current, plan):
        return await next_step(
            db, session, current, "failed", todos.CHECK, todos.STILL_OPEN
        )
    if await _second_look(db, session, current, plan):
        return await next_step(db, session, current, "ok", draft.CHECK, "ok")
    # a link neither this work's messages nor a step ever held is made up: its words stay
    seen = _results(await repo.steps(db, org_id=org, session_id=session.id))
    said = await repo.messages(db, org_id=org, work_id=session.work_id)
    answer = known_links(plan.answer, *(m.text for m in said), *seen)
    answer = registry.visible(answer).strip() or "…"
    home = files.Home(org, session.work_id, "work")
    made = None
    if plan.file and storage:
        work = await repo.get_work(db, org_id=org, work_id=session.work_id)
        heading = re.search(r"^#\s+(.+)$", answer, re.MULTILINE)
        title = heading[1] if heading else work.title if work else ""
        try:
            made = await made_files.keep(
                db, storage, home, answer, plan.file, title=title.replace("*", "")
            )
        except ValidationFailed as exc:
            await repo.set_step(
                db, org_id=org, step_id=current.id, state="failed", reason=exc.code,
                tool_id=MAKE,
            )  # fmt: skip
            return await next_step(db, session, current, "failed", MAKE, exc.code)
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
        await files.attach(db, home, file_ids=[made.id], message_id=message.id)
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


def _results(steps: Sequence[SessionStep]) -> list[str]:
    """What the tools gave back, as text. A draft is the model's own words, never a source."""
    return [
        str(v)
        for s in steps
        if s.tool_id != draft.CHECK
        for v in (s.result or {}).values()
    ]


async def _second_look(
    db: AsyncSession, session: WorkSession, current: SessionStep, plan: Next
) -> bool:
    """A researched answer is sent back once, with what to check (``draft``). Never when too few
    steps are left to do better."""
    org = session.org_id
    steps = await repo.steps(db, org_id=org, session_id=session.id)
    fresh = await repo.get_session(db, org_id=org, session_id=session.id) or session
    if (
        not draft.due(steps)
        or steps_left(fresh, current.n + 1, get_settings()) < 2
        or over_limit(fresh, current.n + 1, get_settings(), datetime.now(UTC))
    ):
        return False
    said = await repo.messages(db, org_id=org, work_id=session.work_id)
    home = files.Home(org, session.work_id, "work")
    sent = [f.text for f in (await files.for_turn(db, home, file_ids=[]))[0]]
    seen = [*_results(steps), *(m.text for m in said), *sent]
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="ok", reason="ok",
        tool_id=draft.CHECK, result=draft.note(plan.answer, seen),
    )  # fmt: skip
    return True


async def _draft(db: AsyncSession, session: WorkSession) -> Next | None:
    """The answer that was being looked at again, if this session has one."""
    if session.parent_id:
        return None
    for s in await repo.steps(db, org_id=session.org_id, session_id=session.id):
        if s.tool_id == draft.CHECK and s.plan:
            return Next.model_validate(s.plan)
    return None


async def _unfinished(
    db: AsyncSession, session: WorkSession, current: SessionStep, plan: Next
) -> bool:
    """An answer while items of its list are open is sent back, once: the model finishes them or says
    why it skips them. Never at the last step it may run: an answer with open items is better than none."""
    left = todos.still_open(plan.todo)
    if not left:
        return False
    org = session.org_id
    fresh = await repo.get_session(db, org_id=org, session_id=session.id) or session
    if steps_left(fresh, current.n + 1, get_settings()) < 2 or any(
        s.tool_id == todos.CHECK
        for s in await repo.steps(db, org_id=org, session_id=session.id)
    ):
        return False
    note = "Not sent: these items are still open. Finish each, or mark it skipped and say why."
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="failed", reason=todos.STILL_OPEN,
        tool_id=todos.CHECK, result={"note": f"{note}\n{todos.lines(left)}"},
    )  # fmt: skip
    return True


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
    approver: str | None = None,
) -> bool:
    """Run the planned step's tool: as the session's person once a reviewer approved it
    (``via="confirm"``, see ``review.approve``), else as the session's agent. The person's Google
    connection, cap and permissions decide, never the approver's: who approved stays on the step
    (``APPROVED_BY``)."""
    org = session.org_id
    if not await repo.claim_step(
        db, org_id=org, step_id=current.id, before="planned", after="acting"
    ):
        return False
    if approver:
        actor = tool_calls.person_actor(org, session.user_id, "confirm")
    else:
        level = await _level(db, session)
        actor = Actor(org, session.user_id, "owner", "session", session.agent_id, level)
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
    tools = await _runnable(db, session, get_settings())
    if not session.parent_id:
        tools |= {agents.SPLIT.id: agents.SPLIT}
    tool = READ_FILE if plan.tool == READ_FILE.id else tools.get(plan.tool)
    if tool is None:  # not a tool it was offered
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason="not_configured"
        )
        return await next_step(
            db, session, current, "failed", plan.tool, "not_configured"
        )
    if (again := await _repeated(db, session, current, tool, plan)) is not None:
        return again
    if tool is agents.SPLIT:
        return await _split(
            db, session, current, {a.name: a.value for a in plan.inputs}
        )
    fresh = await repo.get_session(db, org_id=org, session_id=session.id)
    used = fresh.ai_uses if fresh else session.ai_uses
    if tool.ai_uses and (
        spend := over_spend(used + tool.ai_uses, get_settings(), session.step_limit)
    ):
        await stop(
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
    if (
        actor.via == "session"
        and exfil.needs_review(tool, values)
        # only for read_page, which sends nothing but the address: another tool's inputs could carry data
        and not (
            tool.id == "read_page"
            and values.get("url", "").strip() in await _may_open(db, session)
        )
    ):
        return await _wait(
            db, session, current, tool.id
        )  # a person looks before it goes out
    await _emit(
        db, session, "step", _event(current, "running", title=tool.id, tool=tool.id)
    )
    await db.commit()  # the claim and the event are visible before the tool runs
    work = await repo.get_work(db, org_id=org, work_id=session.work_id)
    call = SessionCall(
        db, llm, org, session.user_id, None, values,
        scope=tuple(work.scope or ()) if work else (), session_id=session.id,
    )  # fmt: skip
    try:
        if tool is READ_FILE:
            out = await _read_file(db, session, values)
        else:
            out = await tool_calls.invoke(tool, call, actor=actor)
    except AppError as exc:
        return await _outcome(db, session, current, tool, exc)
    out.pop(
        registry.SUGGESTIONS, None
    )  # shown with grounded results only, never stored here
    # kept whole and first: a long page is condensed, the way further into its site is not
    links = links_text(getattr(out.get("text"), "links", ()))
    result = {"links": links} if links else {}
    result |= {
        k: await fit(
            llm, registry.visible(v), budget=RESULT_CHARS,
            purpose="what a tool returned in a research session: the next steps and the final answer rest on it",
        )
        for k, v in out.items()
    }  # fmt: skip
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="ok", reason="ok", result=result
    )
    await repo.set_session(db, org_id=org, session_id=session.id, ai_uses=tool.ai_uses)
    return await next_step(db, session, current, "ok", tool.id, "ok")


async def _repeated(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    tool: registry.Tool,
    plan: Next,
) -> bool | None:
    """The same call again (it worked, or failed twice) does not run: told once, the second time it
    ends the session. None: a call that may run."""
    org = session.org_id
    earlier = await repo.steps(db, org_id=org, session_id=session.id)
    asked = {a.name: a.value for a in plan.inputs}
    same = [
        e
        for e in earlier
        if e.n < current.n
        and e.tool_id == tool.id
        and {a["name"]: a["value"] for a in (e.plan or {}).get("inputs", [])} == asked
    ]
    if not any(e.state == "ok" for e in same) and len(same) < 2:
        return None
    if any(e.reason == "repeat" for e in earlier):
        await stop(db, session, current, "repeat", title=tool.id, tool=tool.id)
        return False
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="failed", reason="repeat"
    )
    return await next_step(db, session, current, "failed", tool.id, "repeat")


async def _may_open(db: AsyncSession, session: WorkSession) -> set[str]:
    """The addresses that open whatever their shape: those the person wrote in this work (ADR 0069)
    and the links a page it read gives to its own site. Neither was written by a model, so neither
    carries anything out; a search result still waits for the person (Google's grounding terms, ADR 0082)."""
    org = session.org_id
    said = await repo.messages(db, org_id=org, work_id=session.work_id)
    read = await repo.steps(db, org_id=org, session_id=session.id)
    return addresses(
        "\n".join(
            [m.text for m in said if m.role == "person"]
            + [str((s.result or {}).get("links", "")) for s in read]
        )
    )


async def _read_file(
    db: AsyncSession, session: WorkSession, values: dict[str, str]
) -> dict[str, str]:
    home = files.Home(session.org_id, session.work_id, "work")
    every, _ = await files.for_turn(db, home, file_ids=[])
    seen = await files.view(None, every, [], BackendCapabilities())
    return {"text": compact_json(files.read_more(seen, values))}


async def _outcome(
    db: AsyncSession,
    session: WorkSession,
    current: SessionStep,
    tool: registry.Tool,
    exc: AppError,
) -> bool:
    """A call that gave no answer: it needs the person (the step waits), the tool failed (the
    model sees it at the next step), or it was refused or hit a quota or an outage (the session
    ends)."""
    org = session.org_id
    if isinstance(exc, NeedsReview):
        boss = await helpers.reviewer_of(
            db, org_id=org, agent_id=session.agent_id, tool=tool
        )
        return await _wait(db, session, current, tool.id, by_agent=boss is not None)
    if isinstance(exc, registry.ToolFailed):
        await repo.set_step(
            db, org_id=org, step_id=current.id, state="failed", reason=exc.code
        )
        await repo.set_session(
            db, org_id=org, session_id=session.id, ai_uses=tool.ai_uses
        )
        return await next_step(db, session, current, "failed", tool.id, exc.code)
    await stop(db, session, current, exc.code, title=tool.id, tool=tool.id)
    return False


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
    if await repo.session_status(db, org_id=org, session_id=session.id) != "running":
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
    tasks = agents.tasks(values)
    fresh = await repo.get_session(db, org_id=org, session_id=session.id) or session
    settings = get_settings()
    earlier = await repo.steps(db, org_id=org, session_id=session.id)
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
    db: AsyncSession, session: WorkSession, current: SessionStep, plan: Next
) -> bool:
    """An agent's part is done: its report is kept on its last step, for the session it works for."""
    org = session.org_id
    steps = await repo.steps(db, org_id=org, session_id=session.id)
    seen = [str(v) for s in steps for v in (s.result or {}).values()]
    text = known_links(plan.answer, session.part or "", *seen)
    if not await repo.set_session(
        db, org_id=org, session_id=session.id, status="done", reason="ok",
        only_from=("running",),
    ):  # fmt: skip
        await db.rollback()  # the sweep ended it meanwhile
        return False
    await repo.set_step(
        db, org_id=org, step_id=current.id, state="ok", reason="ok",
        result={"report": registry.visible(text).strip() or "…"},
    )  # fmt: skip
    await _emit(db, session, "done", _event(current, "ok", title="answer"))
    await _rejoin(db, session)
    await db.commit()
    return False


async def _rejoin(db: AsyncSession, part: WorkSession) -> None:
    """An agent ended, well or not (the caller commits). The last one hands every report to the
    session they work for, which goes on with its next step."""
    if part.parent_id is None:
        return
    org = part.org_id
    await repo.lock_session(db, org_id=org, session_id=part.parent_id)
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
