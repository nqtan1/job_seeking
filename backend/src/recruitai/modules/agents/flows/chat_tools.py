"""Routines from chat (ADR 0042, PA-07): write tools the assistant proposes and the user confirms.
The chief's two (ADR 0090): ``make_plan`` (``plans.py``) and ``manage_flow``.
``set_up_job_hunter`` fills the ready-made job hunter (ADR 0035) and its daily schedule;
``run_routine`` starts one of the user's flows, as "Run now" does. No graph is generated:
both only fill what already exists. Chat only (``Tool.chat_only``): never a flow step.
``hunter_args`` and ``routine_args`` are what the chat stores on the card, so the card shows
exactly what the handler then runs (PA-11)."""

import json
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.ai.text import addresses
from recruitai.core.errors import Conflict, NotFound, ValidationFailed
from recruitai.core.tools import Call, Cap, Tool, ToolFailed, register, visible
from recruitai.modules.agents.flows import plans, schedules, starters
from recruitai.modules.agents.flows import repository as repo
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.agents.flows import service as flows
from recruitai.modules.agents.flows.models import Flow
from recruitai.modules.agents.flows.plans import (
    AddressNotTyped,
    RoutineHasOutsideSteps,
)
from recruitai.modules.agents.flows.schemas import RunIn


class RoutineNotFound(ToolFailed):
    code = "routine_not_found"
    default_detail = "No flow has that name."


class RoutineAmbiguous(ToolFailed):
    code = "routine_ambiguous"
    default_detail = "Several flows match that name: say which one."


class RoutineNeedsInput(ToolFailed):
    code = "routine_needs_input"
    default_detail = "That flow needs an input: ask for it."


class RoutineNotScheduled(ToolFailed):
    code = "routine_not_scheduled"
    default_detail = "That flow has no schedule."


def _number(raw: str, default: int, low: int, high: int) -> int:
    try:
        return min(max(int(raw.strip()), low), high)
    except ValueError:
        return default


def hunter_args(values: dict[str, str]) -> dict[str, str]:
    """The job hunter's inputs as its handler uses them (clamped, defaulted): stored on the card."""
    return {
        "query": values.get("query", "").strip(),
        "min_fit": str(_number(values.get("min_fit", ""), starters.MIN_FIT, 0, 100)),
        "hour": str(_number(values.get("hour", ""), starters.DEFAULT_HOUR, 0, 23)),
    }


async def _set_up_job_hunter(c: Call) -> dict[str, str]:
    if c.user_id is None:
        raise ToolFailed()
    args = hunter_args(c.values)
    if not (query := args["query"]):
        raise ValidationFailed("Say what to search for.")
    min_fit, hour = int(args["min_fit"]), int(args["hour"])
    flow, version = await starters.install_job_hunter(
        c.db, org_id=c.org_id, min_fit=min_fit
    )
    # an edited hunter keeps its own threshold
    await starters.set_min_fit(c.db, org_id=c.org_id, hunter=version, min_fit=min_fit)
    schedule = await starters.daily(
        c.db, org_id=c.org_id, user_id=c.user_id, flow=flow, query=query, hour=hour
    )
    return {"flow_id": str(flow.id), "schedule_id": str(schedule.id)}


def match(flows_: list[Flow], name: str) -> Flow:
    """One flow by name, ignoring case: an exact name wins, else a unique prefix."""
    wanted = " ".join(name.split()).casefold()
    for test in (str.__eq__, str.startswith):
        hits = [f for f in flows_ if test(" ".join(f.name.split()).casefold(), wanted)]
        if len(hits) == 1:
            return hits[0]
        if hits:
            raise RoutineAmbiguous()
    raise RoutineNotFound()


async def routine(db: AsyncSession, *, org_id: UUID, flow_id: str, name: str) -> Flow:
    """The flow ``run_routine`` starts: by id (the card's), else by the model's name. A live flow
    of this org with no outside step, else a fixed code."""
    if not flow_id:
        if not name.strip():
            raise RoutineNotFound()
        flow_id = str(match(await flows.list_flows(db, org_id=org_id), name).id)
    try:
        flow, version = await flows.get_detail(db, org_id=org_id, flow_id=UUID(flow_id))
    except (NotFound, ValueError):
        raise RoutineNotFound() from None
    if flow.archived_at is not None:
        raise RoutineNotFound()
    if await flows.leaves_app(db, org_id, flows.graph_of(version)):
        raise RoutineHasOutsideSteps()
    return flow


GIVEN = "input_"  # how a card keeps the flow's own inputs, so it shows each one


def _given(raw: str) -> dict[str, str]:
    """The model's ``inputs`` (a JSON object) as text values; anything else counts as none."""
    try:
        data = json.loads(raw or "{}")
    except ValueError:
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        str(k): kept
        for k, v in data.items()
        if isinstance(v, str) and (kept := visible(v).strip())
    }


async def _scheduled(db: AsyncSession, org_id: UUID, flow_id: UUID) -> RunIn | None:
    """The inputs a flow is scheduled with, so "run my job hunter" just works."""
    saved = await repo.list_schedules(db, org_id=org_id, flow_id=flow_id)
    if not saved:
        return None
    return RunIn(inputs=dict(saved[0].inputs), job_id=saved[0].job_id)


async def routine_args(
    db: AsyncSession,
    org_id: UUID,
    values: dict[str, str],
    flow_id: UUID | None = None,
    *,
    said: str = "",
) -> dict[str, str]:
    """What a ``run_routine`` card stores: the resolved flow's id and real name, and the inputs
    given for it (only the ones its Start step has). ``flow_id``: the flow being chatted with.
    ``said``: the person's message. A run may open the addresses in its inputs (ADR 0069), so each
    one must be in it: a hostile page could have made the model write any other."""
    flow = await routine(
        db,
        org_id=org_id,
        flow_id=str(flow_id or ""),
        name=values.get("name", ""),
    )
    _, version = await flows.get_detail(db, org_id=org_id, flow_id=flow.id)
    fields = flows.start_fields(version)
    given = _given(values.get("inputs", ""))
    kept = {f.name: given[f.name] for f in fields if f.name in given}
    if addresses("\n".join(kept.values())) - addresses(said):
        raise AddressNotTyped()
    if any(f.required and f.name not in kept for f in fields):
        saved = await _scheduled(db, org_id, flow.id)
        have = {**(saved.inputs if saved else {}), **kept}
        if any(f.required and not have.get(f.name, "").strip() for f in fields):
            raise RoutineNeedsInput()
    return {
        "name": flow.name,
        "flow_id": str(flow.id),
        **{GIVEN + k: v for k, v in kept.items()},
    }


async def _run_routine(c: Call) -> dict[str, str]:
    if c.user_id is None:
        raise ToolFailed()
    flow = await routine(
        c.db, org_id=c.org_id, flow_id=c.get("flow_id"), name=c.get("name")
    )
    given = {
        k.removeprefix(GIVEN): v for k, v in c.values.items() if k.startswith(GIVEN)
    }
    saved = await _scheduled(c.db, c.org_id, flow.id) or RunIn(job_id=c.job_id)
    data = RunIn(inputs={**saved.inputs, **given}, job_id=saved.job_id or c.job_id)
    run, _ = await flow_runs.start_run(
        c.db,
        org_id=c.org_id,
        user_id=c.user_id,
        flow_id=flow.id,
        data=data,
        idempotency_key=None,
    )
    return {"run_id": str(run.id)}


ACTIONS = ("run", "pause", "resume", "stop")


async def plan_args(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    values: dict[str, str],
    typed: set[str],
) -> dict[str, str]:
    """A ``make_plan`` card: the flow named in ``flow`` is changed, else a new one is planned."""
    target = None
    if name := values.get("flow", "").strip():
        target = match(await flows.list_flows(db, org_id=org_id), name)
    return await plans.draft(
        db,
        llm,
        org_id=org_id,
        user_id=user_id,
        request=values["request"],
        target=target,
        typed=typed,
    )


async def manage_args(
    db: AsyncSession, org_id: UUID, values: dict[str, str], *, said: str
) -> dict[str, str] | None:
    """A ``manage_flow`` card (None: unknown action). Running follows ``run_routine``'s rules, and
    so does resuming: the chat never sets going what sends messages (ADR 0042)."""
    action = values.get("action", "").strip().lower()
    if action not in ACTIONS:
        return None
    if action == "run":
        return await routine_args(db, org_id, values, said=said) | {"action": action}
    flow = match(await flows.list_flows(db, org_id=org_id), values.get("name", ""))
    if action == "resume":
        await routine(db, org_id=org_id, flow_id=str(flow.id), name="")
    if action != "stop" and not await repo.list_schedules(
        db, org_id=org_id, flow_id=flow.id
    ):
        raise RoutineNotScheduled()
    return {"name": flow.name, "action": action, "flow_id": str(flow.id)}


async def _manage_flow(c: Call) -> dict[str, str]:
    action = c.get("action")
    if action == "run":
        return {"flow_id": c.get("flow_id"), **await _run_routine(c)}
    if action == "resume":
        await routine(c.db, org_id=c.org_id, flow_id=c.get("flow_id"), name="")
    flow = await flows.get_flow(c.db, org_id=c.org_id, flow_id=UUID(c.get("flow_id")))
    flow_id = flow.id
    for s in await repo.list_schedules(c.db, org_id=c.org_id, flow_id=flow_id):
        await schedules.set_enabled(
            c.db, org_id=c.org_id, schedule_id=s.id, enabled=action == "resume"
        )
    if action == "stop":
        for run_id in await repo.live_run_ids(c.db, org_id=c.org_id, flow_id=flow_id):
            try:
                await flow_runs.cancel_run(c.db, org_id=c.org_id, run_id=run_id)
            except Conflict:
                pass  # it ended meanwhile
    return {"flow_id": str(flow_id)}


for _tool, _handler in (
    (
        Tool(
            "set_up_job_hunter",
            "core",
            (("query", True), ("min_fit", False), ("hour", False)),
            ("flow_id", "schedule_id"),
            description="Set up a daily flow that finds new job offers for a search and prepares the good ones.",
            effect="write",
            cap=Cap(3),
            chat=True,
            chat_only=True,
            flag="helpers_enabled",
        ),
        _set_up_job_hunter,
    ),
    (
        Tool(
            "run_routine",
            "core",
            (("name", True), ("inputs", False)),
            ("run_id",),
            description="Start one of the user's flows now, by its name. inputs: a JSON object "
            "with the values its Start step asks for, if any.",
            effect="write",
            cap=Cap(20),
            chat=True,
            chat_only=True,
            flag="helpers_enabled",
        ),
        _run_routine,
    ),
    (
        Tool(
            "make_plan",
            "core",
            (("request", True), ("flow", False)),
            ("flow_id", "schedule_id", "run_id"),
            description="Plan an automation that does what the user wants (once or on a schedule), "
            "or change one of their flows. Use it when they want something watched, repeated or "
            "prepared for them; not for a question you can answer now. It sends nothing to anyone "
            "else.",
            hints={
                "request": "The whole wish in their words: what, how often, at what time, and "
                "any limit they gave.",
                "flow": "Only to change a flow they already have: its name.",
            },
            effect="write",
            cap=Cap(10),
            ai_uses=1,
            chat=True,
            chat_only=True,
            flag="chief_enabled",
        ),
        plans.apply,
    ),
    (
        Tool(
            "manage_flow",
            "core",
            (("name", True), ("action", True), ("inputs", False)),
            ("flow_id", "run_id"),
            description="Run now, pause, resume or stop one of the user's flows, by its name. "
            "Stop also cancels what is running.",
            hints={
                "action": "run, pause, resume or stop.",
                "inputs": "For run only: a JSON object with the values its Start step asks for.",
            },
            effect="write",
            cap=Cap(20),
            chat=True,
            chat_only=True,
            flag="chief_enabled",
        ),
        _manage_flow,
    ),
):
    register(_tool, _handler)
