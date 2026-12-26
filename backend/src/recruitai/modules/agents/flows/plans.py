"""A plan the Assistant makes and the person confirms (ADR 0090). ``draft`` turns a request into the
card's args: one model call, then code checks the plan and builds a graph that is not saved.
``apply`` runs once, on confirm: the flow, its plan, its schedule, a first run. ``state`` is what
the chat knows of the planned flows."""

import json
import re
from typing import Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai import usage
from recruitai.ai.gateway import LLMGateway, TextPart, generate_retrying_invalid
from recruitai.ai.prompts.chief import PLAN_FEATURE, PLAN_MESSAGE, PLAN_SYSTEM
from recruitai.ai.text import addresses, fence
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.errors import ValidationFailed
from recruitai.core.tools import Call, ToolFailed, one_line, visible
from recruitai.modules.agents.flows import draft as drafts
from recruitai.modules.agents.flows import engine, schedules, starters
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as repo
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.agents.flows import service as flows
from recruitai.modules.agents.flows.models import Flow
from recruitai.modules.agents.flows.runs import REPORT_CALLS
from recruitai.modules.agents.flows.schemas import (
    FlowCreate,
    FlowVersionCreate,
    RunIn,
    ScheduleIn,
)
from recruitai.modules.agents.helpers import service as helpers

NOTE = "planned in the chat"
PLANS_SHOWN = 10
MAX_STEPS = 6
MAX_FIELDS = 6
GOAL_CHARS = 1_000
_REF = re.compile(r"\{\{\s*(start|s[1-9])\.([a-z][a-z0-9_]{0,31})\s*\}\}")


class PlanInvalid(ToolFailed):
    code = "plan_invalid"
    default_detail = "That could not be planned. Say it another way."


class AddressNotTyped(ToolFailed):
    code = "address_not_typed_by_user"
    default_detail = "Write the web address in your message to use it."


class RoutineHasOutsideSteps(ToolFailed):
    code = "routine_has_outside_steps"
    default_detail = "That flow sends messages: run it from its own page."


class PlanTooComplex(ToolFailed):
    code = "plan_too_complex"
    default_detail = "This flow has steps a plan cannot hold: change it in Automate."


class ScheduleLimit(ToolFailed):
    code = "schedule_limit"
    default_detail = "You have the most schedules allowed: stop or delete one first."


class _Value(BaseModel):
    name: str
    value: str = Field(default="", max_length=1_000)

    @field_validator("value")
    @classmethod
    def _seen(cls, value: str) -> str:
        return visible(value)  # what runs is what the card can show


class PlanStep(BaseModel):
    step: str
    title: str = ""
    inputs: list[_Value] = Field(default_factory=list)


class Plan(BaseModel):
    """Model output: checked and built into a graph by code."""

    kind: Literal["job_search", "steps"]
    name: str
    goal: str
    query: str = ""
    min_fit: int = starters.MIN_FIT
    steps: list[PlanStep] = Field(default_factory=list, max_length=MAX_STEPS)
    start: list[_Value] = Field(default_factory=list)
    cadence: Literal["none", "hourly", "daily", "weekly"] = "none"
    at_time: str = ""
    weekday: int | None = None


Agents = dict[str, tuple[str, str, g.AgentInfo]]  # id -> (name, description, spec)


def _blocks() -> dict[str, registry.Tool]:
    """A draft's blocks, minus those that reach other people or need a job."""
    return {
        i: t
        for i, t in drafts._blocks(get_settings()).items()
        if t.effect != "outside" and not t.needs_job
    }


async def _agents(db: AsyncSession, org_id: UUID) -> Agents:
    found: Agents = {}
    for agent, _ in await helpers.list_agents(db, org_id=org_id):
        _, version = await helpers.get_detail(db, org_id=org_id, agent_id=agent.id)
        spec = helpers.spec_of(version)
        if {"job", "fit"} & set(spec.context_sources):
            continue  # a planned flow has no job to give
        info = g.AgentInfo(spec=spec, agent_id=agent.id, version=version.version)
        found[str(agent.id)] = (agent.name, agent.description, info)
    return found


def _catalogue(blocks: dict[str, registry.Tool], agents: Agents) -> str:
    lines = [registry.menu_line(t) for t in blocks.values()]
    for aid, (name, does, info) in agents.items():
        takes = ", ".join(i.name for i in info.spec.inputs) or "notes"
        gives = [f.name for f in info.spec.output.fields] or ["text"]
        lines.append(
            f"- {aid}: the user's agent “{fence(name)}”: {fence(one_line(does)[:200])}"
            f" Takes: {takes}. Gives back: {', '.join(gives)}."
        )
    return "\n".join(lines)


async def _current(db: AsyncSession, org_id: UUID, flow: Flow) -> str:
    """The flow being changed, as the planner reads it (its own text: fenced)."""
    _, version = await flows.get_detail(db, org_id=org_id, flow_id=flow.id)
    plan = await repo.get_plan(db, org_id=org_id, flow_id=flow.id)
    saved = await repo.list_schedules(db, org_id=org_id, flow_id=flow.id)
    s = saved[0] if saved else None
    graph = flows.graph_of(version)
    data = {
        "name": flow.name,
        "goal": plan.goal if plan else flow.description,
        "cadence": s.cadence if s and s.enabled else "none",
        "at_time": s.at_time if s else None,
        "weekday": s.weekday if s else None,
        "inputs": s.inputs if s else {},
        "steps": [
            str(n.agent_id) if isinstance(n, g.AgentNode) else n.tool
            for n in graph.nodes
            if isinstance(n, g.ToolNode | g.AgentNode)
        ],
        "links": [m.value for e in graph.edges for m in e.map],
    }
    text = fence(json.dumps(data, ensure_ascii=False))
    return f"\n<current_plan>\n{text}\n</current_plan>\n"


def _literal(value: str) -> str:
    """A planned value as the card says it, or "" when it holds no text of the plan's own."""
    if not _REF.sub("", value).strip():
        return ""
    return one_line(
        _REF.sub(lambda m: f"[{m[2] if m[1] == 'start' else m[1][1:]}]", value)
    )


def _slot(name: str) -> str:
    return "{{" + name + "}}"


class _Builder:
    """Input -> the plan's steps -> Output. A value takes from one source; each step is also linked
    to the one before it, so the order is kept."""

    def __init__(self, agents: dict[UUID, g.AgentInfo], start: dict[str, str]) -> None:
        self.agents = agents
        self.start = start
        self.nodes: list[dict[str, Any]] = []
        self.built: list[Any] = []  # the same steps, as graph nodes
        self.edges: list[dict[str, Any]] = []
        self.first = uuid4()

    def _outputs(self, ref: str) -> list[str]:
        if ref == "start":
            return list(self.start)
        return g.output_names(self.built[int(ref[1:]) - 1], self.agents)

    def _template(self, value: str, before: str) -> tuple[str, str]:
        """(source, the edge's template) of one planned value; literal text rides ``before``."""
        refs = {m[1] for m in _REF.finditer(value)}
        earlier = {"start", *(f"s{i}" for i in range(1, len(self.built)))}
        if len(refs) > 1 or refs - earlier:
            raise PlanInvalid()
        source = refs.pop() if refs else before

        def field(m: re.Match[str]) -> str:
            name = m[2]
            if source == "start":
                self.start.setdefault(name, "")
            elif name not in (outs := self._outputs(source)) and outs:
                name = outs[0]
            return _slot(name)

        return source, _REF.sub(field, value)

    def _link(self, source: str, to: UUID, maps: list[tuple[str, str]]) -> None:
        node = (
            self.first if source == "start" else self.nodes[int(source[1:]) - 1]["id"]
        )
        self.edges.append({
            "id": uuid4(), "from": {"node": node}, "to": to,
            "map": [{"input": i, "value": v} for i, v in maps],
        })  # fmt: skip

    def add(self, node: dict[str, Any], values: list[_Value], goal: str) -> None:
        before = f"s{len(self.built)}" if self.built else "start"
        node_id = uuid4()
        node["id"] = node_id
        node["position"] = {"x": 280 * (len(self.built) + 1), "y": 100}
        built = g.Graph.model_validate({"nodes": [node]}).nodes[0]
        takes = g.input_names(built, self.agents)
        self.nodes.append(node)
        self.built.append(built)
        wanted = {n for n, _ in takes}
        given = {
            v.name: v.value for v in values if v.name in wanted and v.value.strip()
        }
        links: dict[str, list[tuple[str, str]]] = {before: []}
        for name, value in given.items():
            # a run opens only addresses no model wrote (ADR 0069): not one a step found
            if name == "url" and any(m[1] != "start" for m in _REF.finditer(value)):
                raise PlanInvalid()
            source, template = self._template(value, before)
            links.setdefault(source, []).append((name, template))
        # a required input left empty (or a step given nothing) is fed as a draft would
        missing = [n for n, required in takes if required and n not in given]
        if not given and not missing and takes:
            missing = [takes[0][0]]
        if "url" in missing:
            raise PlanInvalid()
        for name in missing:
            if before == "start":
                self.start.setdefault(name, goal[:500])
                links[before].append((name, _slot(name)))
            else:
                links[before] += drafts._maps(self._outputs(before), [(name, True)])
        for source, maps in links.items():
            self._link(source, node_id, maps)

    def graph(self, goal: str) -> tuple[g.Graph, dict[str, str]]:
        start = self.start or {"goal": goal[:500]}
        used = self.start.keys()
        if len(start) > MAX_FIELDS or any(not start[n].strip() for n in used):
            raise PlanInvalid()
        last = f"s{len(self.built)}"
        outs = self._outputs(last)[:MAX_FIELDS] or ["result"]
        end_id = uuid4()
        end = {
            "id": end_id, "type": "output", "fields": [drafts._field(o) for o in outs],
            "position": {"x": 280 * (len(self.built) + 1), "y": 100},
        }  # fmt: skip
        fields = [drafts._field(n) | {"required": n in used} for n in start]
        first = {"id": self.first, "type": "input", "fields": fields}
        self._link(last, end_id, [(o, _slot(o)) for o in self._outputs(last)[:6]])
        nodes = [first, *self.nodes, end]
        return g.Graph.model_validate({"nodes": nodes, "edges": self.edges}), start


async def _graph(
    db: AsyncSession, org_id: UUID, plan: Plan, agents: Agents, flow_id: UUID | None
) -> tuple[g.Graph, dict[str, str], list[dict[str, str]]]:
    """(graph, start values, the card's steps) of a "steps" plan, or ``PlanInvalid``."""
    blocks = _blocks()
    if not plan.steps:
        raise PlanInvalid()
    infos = {UUID(a): info for a, (_, _, info) in agents.items()}
    try:
        nodes = [
            await drafts._step(db, org_id, s.step, blocks, set(agents))
            for s in plan.steps
        ]
        versions = {
            n["agent_version_id"]: infos[n["agent_id"]]
            for n in nodes
            if n["type"] == "agent"
        }
        start = {v.name: v.value for v in plan.start if v.value.strip()}
        builder = _Builder(versions, start)
        for node, step in zip(nodes, plan.steps):
            builder.add(node, step.inputs, plan.goal)
        graph, values = builder.graph(plan.goal)
    except (ValidationFailed, ValidationError):  # unknown step, a graph that is not one
        raise PlanInvalid() from None
    loaded = await engine.load_agents(db, org_id=org_id, graph=graph)
    issues = await flows.check(
        db, org_id=org_id, graph=graph, agents=loaded, flow_id=flow_id
    )
    if flows.settings_errors(graph) or any(i.severity == "error" for i in issues):
        raise PlanInvalid()
    steps = [
        {
            "title": one_line(visible(s.title))[:120],
            "who": agents[s.step][0] if s.step in agents else s.step,
            # the text the plan itself puts in the step: the person confirms that too
            "with": "; ".join(t for v in s.inputs if (t := _literal(v.value))),
        }
        for s in plan.steps
    ]
    return graph, values, steps


def _check_addresses(plan: Plan, typed: set[str], current: str) -> None:
    """A run may open the addresses a plan holds (ADR 0069): each one must be the person's."""
    written = [plan.name, plan.goal, plan.query, *(v.value for v in plan.start)]
    written += [t for s in plan.steps for t in (s.title, *(v.value for v in s.inputs))]
    if addresses("\n".join(written)) - typed - addresses(current):
        raise AddressNotTyped()


async def _refuse_complex(db: AsyncSession, org_id: UUID, flow: Flow) -> None:
    """A plan is a line of plain steps: rebuilding a flow made by hand would drop its conditions."""
    _, version = await flows.get_detail(db, org_id=org_id, flow_id=flow.id)
    blocks = _blocks()
    for n in flows.graph_of(version).nodes:
        plain = isinstance(n, g.InputNode | g.OutputNode | g.AgentNode)
        if not plain and not (isinstance(n, g.ToolNode) and n.tool in blocks):
            raise PlanTooComplex()


async def draft(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    request: str,
    target: Flow | None,
    typed: set[str],
) -> dict[str, str]:
    """The card of one plan: one model call, checked by code. Nothing is saved."""
    if target and target.name != starters.HUNTER:
        await _refuse_complex(db, org_id, target)
    agents = await _agents(db, org_id)
    current = await _current(db, org_id, target) if target else ""
    message = PLAN_MESSAGE.format(
        steps=_catalogue(_blocks(), agents), current=current, request=fence(request)
    )
    await db.commit()  # nothing held open across the model call
    plan = await generate_retrying_invalid(
        llm, schema=Plan, system=PLAN_SYSTEM, parts=[TextPart(message)],
        feature=PLAN_FEATURE,
    )  # fmt: skip
    _check_addresses(plan, typed, current)
    return await _card(db, org_id, user_id, plan, agents, target)


async def _card(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    plan: Plan,
    agents: Agents,
    target: Flow | None,
) -> dict[str, str]:
    goal = one_line(visible(plan.goal))[:GOAL_CHARS]
    name = one_line(visible(plan.name))[:80] or "New flow"
    query = one_line(visible(plan.query))[:200]
    graph, min_fit = "", ""
    values: dict[str, str] = {}
    steps: list[dict[str, str]] = []
    keep = False
    search = plan.kind == "job_search"
    if target and search != (target.name == starters.HUNTER):
        raise PlanInvalid()
    if search:
        if not query:
            raise PlanInvalid()
        per_run = starters.hunter_cost()
        if hunter := await starters.installed(db, org_id=org_id):
            # there is one per person: this changes it, as the person has made it
            keep = target is None and plan.cadence == "none"
            target, existing = hunter[0], flows.graph_of(hunter[1])
            if await flows.leaves_app(db, org_id, existing):
                raise RoutineHasOutsideSteps()
            per_run = await flows.run_cost(db, org_id=org_id, graph=existing)
        name, values = starters.HUNTER, {"query": query}
        min_fit = str(min(max(plan.min_fit, 0), 100))
    else:
        query = ""
        built, values, steps = await _graph(
            db, org_id, plan, agents, target.id if target else None
        )
        graph = built.model_dump_json(by_alias=True)
        per_run = await flows.run_cost(db, org_id=org_id, graph=built)
        name = target.name if target else name
    when = drafts._schedule(plan)
    saved = (
        await repo.list_schedules(db, org_id=org_id, flow_id=target.id)
        if target
        else []
    )
    quota = await usage.effective_quota(
        db, user_id=user_id, quota=get_settings().ai_daily_quota_per_user
    )
    # a search asked for once leaves the schedule they have alone
    keep = keep and bool(saved and saved[0].enabled)
    cadence = saved[0].cadence if keep else plan.cadence
    runs_a_day = 24 if cadence == "hourly" else 1
    per_run += REPORT_CALLS
    weekday = when.weekday if when else None
    args = {
        "name": name,
        "goal": goal or name,
        "steps": json.dumps(steps, ensure_ascii=False),
        "kind": plan.kind,
        "query": query,
        "min_fit": min_fit,
        "cadence": "keep" if keep else plan.cadence,
        "at_time": (when.at_time if when else None) or "",
        "weekday": "" if weekday is None else str(weekday),
        "timezone": saved[0].timezone
        if saved
        else await starters.zone(db, org_id, user_id),
        "ai_per_run": str(per_run),
        # a day's runs and one more by hand, never past what the person has (but one run fits)
        "ai_per_day": str(max(per_run, min(per_run * (runs_a_day + 1), quota))),
        "inputs": json.dumps(values, ensure_ascii=False),
        "graph": graph,
    }
    if (
        target
    ):  # confirming a card after the flow was edited is refused, not an overwrite
        args |= {"flow_id": str(target.id), "version": str(target.current_version)}
    return args


async def _save_flow(c: Call) -> tuple[UUID, dict[str, str]]:
    """The confirmed flow (made, or a new version of ``flow_id``) and its start values."""
    if c.get("kind") == "job_search":
        min_fit = int(c.get("min_fit"))
        flow, version = await starters.install_job_hunter(
            c.db, org_id=c.org_id, min_fit=min_fit
        )
        if await flows.leaves_app(c.db, c.org_id, flows.graph_of(version)):
            raise RoutineHasOutsideSteps()  # edited since the card
        await starters.set_min_fit(
            c.db, org_id=c.org_id, hunter=version, min_fit=min_fit
        )
        return flow.id, {"query": c.get("query")}
    graph = g.Graph.model_validate_json(c.get("graph"))
    values = json.loads(c.get("inputs"))
    if flow_id := c.get("flow_id"):
        flow = await flows.get_flow(c.db, org_id=c.org_id, flow_id=UUID(flow_id))
        data = FlowVersionCreate(based_on=int(c.get("version")), graph=graph, note=NOTE)
        await flows.add_version(c.db, org_id=c.org_id, flow_id=flow.id, data=data)
        return flow.id, values
    flow, _ = await flows.create_flow(
        c.db,
        org_id=c.org_id,
        data=FlowCreate(
            name=c.get("name"),
            description=c.get("goal")[:200],
            graph=graph,
            note=NOTE,
        ),
    )
    return flow.id, values


async def _schedule(
    c: Call, user_id: UUID, flow_id: UUID, values: dict[str, str]
) -> str:
    """The flow's one schedule as planned; "never" turns the old one off. Its id, else ""."""
    cadence = c.get("cadence")
    if cadence == "keep":
        return ""
    if cadence == "none":
        for s in await repo.list_schedules(c.db, org_id=c.org_id, flow_id=flow_id):
            await schedules.set_enabled(
                c.db, org_id=c.org_id, schedule_id=s.id, enabled=False
            )
        return ""
    data = ScheduleIn.model_validate(
        {
            "cadence": cadence,
            "at_time": c.get("at_time") or None,
            "weekday": int(c.get("weekday")) if c.get("weekday") else None,
            "timezone": c.get("timezone"),
            "inputs": values,
            "job_id": None,
        }
    )
    s = await schedules.put(
        c.db, org_id=c.org_id, user_id=user_id, flow_id=flow_id, data=data
    )
    return str(s.id)


async def _first_run(
    c: Call, user_id: UUID, flow_id: UUID, values: dict[str, str]
) -> str:
    """One run now; "" when no slot or no AI call is left: the plan is kept."""
    used = await usage.count_calls_today(c.db, user_id=user_id)
    quota = await usage.effective_quota(
        c.db, user_id=user_id, quota=get_settings().ai_daily_quota_per_user
    )
    if used + int(c.get("ai_per_run")) > quota:
        return ""
    try:
        run, _ = await flow_runs.start_run(
            c.db,
            org_id=c.org_id,
            user_id=user_id,
            flow_id=flow_id,
            data=RunIn(inputs=values),
            idempotency_key=None,
        )
    except (flow_runs.OrgBusy, flow_runs.PlanBudget):
        return ""
    return str(run.id)


async def apply(c: Call) -> dict[str, str]:
    """``make_plan``'s handler, run once on confirm (the action is claimed before). Order: the flow,
    its plan, its schedule, the run. Each commits, so a failure leaves at most a flow that is not
    scheduled, never a schedule without its budget, and nothing is tried again by itself."""
    user_id = c.user_id
    if user_id is None:
        raise ToolFailed()
    # refused before anything is made: a new flow that needs a schedule must have room for one
    new = c.get("kind") == "steps" and not c.get("flow_id")
    if (
        new
        and c.get("cadence") != "none"
        and await repo.count_schedules(c.db, org_id=c.org_id)
        >= schedules.MAX_SCHEDULES_PER_ORG
    ):
        raise ScheduleLimit()
    flow_id, values = await _save_flow(c)
    await repo.put_plan(
        c.db,
        org_id=c.org_id,
        user_id=user_id,
        flow_id=flow_id,
        goal=c.get("goal")[:GOAL_CHARS],
        ai_per_day=int(c.get("ai_per_day")),
    )
    await c.db.commit()
    schedule_id = await _schedule(c, user_id, flow_id, values)
    run_id = await _first_run(c, user_id, flow_id, values)
    return {"flow_id": str(flow_id), "schedule_id": schedule_id, "run_id": run_id}


async def goal_of(db: AsyncSession, *, org_id: UUID, flow_id: UUID) -> str:
    plan = await repo.get_plan(db, org_id=org_id, flow_id=flow_id)
    return plan.goal if plan else ""


async def state(db: AsyncSession, *, org_id: UUID) -> str:
    """The planned flows, one line each (their names and goals are data: the caller fences)."""
    lines = []
    for plan, flow in await repo.planned_flows(db, org_id=org_id, limit=PLANS_SHOWN):
        saved = await repo.list_schedules(db, org_id=org_id, flow_id=flow.id)
        runs = await repo.list_runs(db, org_id=org_id, flow_id=flow.id, limit=3)
        when = "not scheduled"
        if saved:
            s = saved[0]
            when = " ".join(x for x in (s.cadence, s.at_time, s.timezone) if x)
            if s.weekday is not None:
                when += f" (weekday {s.weekday}, 0 = Monday)"
            if not s.enabled or s.paused_reason:
                when += ", paused"
        last = "never run"
        if runs:
            last = f"last run {runs[0].status} {runs[0].created_at:%Y-%m-%d %H:%M} UTC"
        if any(r.status == "waiting" for r in runs):
            last += ", waiting for their review"
        goal = one_line(plan.goal)[:200]
        lines.append(f"- {one_line(flow.name)}: {goal} [{when}; {last}]")
    return "\n".join(lines)
