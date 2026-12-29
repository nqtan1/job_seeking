"""Runs a flow (ADR 0031). ``execute`` is idempotent and resumable: it recomputes where it is from
the stored step rows, so a repeated delivery, a resume after a failure, or a restart all do the
same thing. Every state change is committed before the next model call, so no transaction is held
open across it and a crash leaves an honest record.

Isolation: a step's input is built only from the ``map`` of its incoming, active edges. Steps are
keyed by node id, so the same helper used twice is two independent steps."""

import logging
import time
from datetime import datetime
from typing import Any, NoReturn
from uuid import UUID

from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.config import get_settings
from recruitai.core import inbox
from recruitai.core import tools as registry
from recruitai.core.errors import AppError
from recruitai.core.tasks import enqueue
from recruitai.modules.agents.blocks import tools
from recruitai.modules.agents.flows import agent_step, inputs, tool_step
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as flow_repo
from recruitai.modules.agents.flows.models import FlowRun, FlowRunStep
from recruitai.modules.agents.helpers import repository, service

logger = logging.getLogger(__name__)

RUN_TIMEOUT_S = 300.0
TOOLS_S = 120.0  # more for each agent step with tools: up to 3 plans and their calls
REVIEW_S = (
    120.0  # more time for each round of a team review (two model calls, maybe tools)
)


def time_budget(
    nodes: dict[UUID, Any], agents: dict[UUID, g.AgentInfo] | None = None
) -> float:
    """Seconds a run may take before its next step is refused: the base, plus time for every agent
    step that uses tools (several rounds of them, ADR 0095) and for every team review in the flow
    (up to 1 + 2 x rounds model calls on one step)."""
    steps = [n for n in nodes.values() if isinstance(n, g.AgentNode)]
    infos = [(agents or {}).get(n.agent_version_id) for n in steps]
    return (
        RUN_TIMEOUT_S
        + TOOLS_S * sum(bool(i and i.spec.run_tools and i.spec.tools) for i in infos)
        + sum(
            REVIEW_S * (1 + (n.rounds or 2)) for n in steps if n.reviewer_id is not None
        )
    )


RUN_TASK = "agents:run_flow"  # registered by the worker (worker.py, namespace "agents")
REPORT_TASK = "coach:plan_report"


class _Stop(Exception):
    """The run ended (failed or cancelled) or parked (wait, review): unwinds to ``execute``."""


async def enqueue_run(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    run_id: UUID,
    schedule_at: datetime | None = None,
    lock: str | None = None,
) -> None:
    await enqueue(
        db,
        task=RUN_TASK,
        org_id=org_id,
        kind="agents.run_flow",
        task_kwargs={
            "org_id": str(org_id),
            "user_id": str(user_id),
            "run_id": str(run_id),
        },
        schedule_at=schedule_at,
        lock=lock,
    )


async def load_agents(
    db: AsyncSession, *, org_id: UUID, graph: g.Graph
) -> dict[UUID, g.AgentInfo]:
    ids = [n.agent_version_id for n in graph.nodes if isinstance(n, g.AgentNode)]
    pairs = await repository.versions_by_ids(db, org_id=org_id, version_ids=ids)
    return {
        v.id: g.AgentInfo(spec=service.spec_of(v), agent_id=a.id, version=v.version)
        for v, a in pairs
    }


async def execute(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    run_id: UUID,
    kit: tools.ToolKit | None = None,
) -> None:
    if not await flow_repo.claim_run(db, org_id=org_id, run_id=run_id):
        await db.rollback()
        return  # already running, finished or cancelled: a duplicate delivery does nothing
    await db.commit()
    began = time.monotonic()
    try:
        result, quiet = await _advance(
            db, llm, kit or tools.default_kit(), org_id=org_id, run_id=run_id
        )
    except _Stop:
        _log_end(run_id, began)
        return
    except BaseException as exc:
        crashed = isinstance(exc, Exception)
        logger.error("flow run stopped", extra={"error_type": type(exc).__name__})
        try:
            await db.rollback()
            if await flow_repo.fail_active_run(
                db,
                org_id=org_id,
                run_id=run_id,
                code="run_failed" if crashed else "worker_stopped",
            ):
                await report(db, org_id=org_id, run_id=run_id)
            await db.commit()
        except BaseException:  # noqa: BLE001  (best effort; the stale-run sweep is the backstop)
            logger.error("could not record the stop of a flow run")
        if not crashed:
            raise
        return
    await flow_repo.finish_run(
        db, org_id=org_id, run_id=run_id, status="done", result=result
    )
    await report(db, org_id=org_id, run_id=run_id, quiet=quiet)
    await db.commit()
    _log_end(run_id, began, "done")


async def report(
    db: AsyncSession, *, org_id: UUID, run_id: UUID, quiet: bool = False
) -> None:
    """Call, in the same transaction, whenever a run ends: the run's own inbox line (not for a
    ``quiet`` one), then the one about the runs a for_each started."""
    if not quiet:
        await _report_run(db, org_id=org_id, run_id=run_id)
        await _queue_report(db, org_id=org_id, run_id=run_id)
    await _report_children(db, org_id=org_id, run_id=run_id)


async def _report_run(db: AsyncSession, *, org_id: UUID, run_id: UUID) -> None:
    """Tell the user in their Assistant conversation (ADR 0042, ``core.inbox``), in the caller's
    transaction: top-level runs only (not for_each children), and only a run this call ended (a
    cancel that landed first stays silent). The text holds the flow's name and a fixed code."""
    ended = await flow_repo.ended_top_run(db, org_id=org_id, run_id=run_id)
    if ended is None:
        return
    user_id, status, code, name = ended
    if user_id is None:
        return
    if status == "done" and await _planned(db, org_id, run_id):
        return  # ``_queue_report`` tells it, with what the runs it started found
    await inbox.post(
        db,
        org_id=org_id,
        user_id=user_id,
        kind="run_done" if status == "done" else "run_failed",
        params={"name": name, "code": code or ""},
        link=f"/automations/runs/{run_id}",
    )


async def _planned(db: AsyncSession, org_id: UUID, run_id: UUID) -> bool:
    if not get_settings().chief_enabled:
        return False
    run = await flow_repo.get_run(db, org_id=org_id, run_id=run_id)
    return run is not None and (
        await flow_repo.get_plan(db, org_id=org_id, flow_id=run.flow_id) is not None
    )


async def _queue_report(db: AsyncSession, *, org_id: UUID, run_id: UUID) -> None:
    """A planned flow (ADR 0090) gets a short report instead of the "done" line, once its run and
    every run it started have ended: a job of the coach's (by name: agents never import it), queued
    in the caller's transaction, with ids only."""
    if not get_settings().chief_enabled:
        return
    family = await flow_repo.ended_family(db, org_id=org_id, run_id=run_id)
    if family is None:
        return
    top_id, user_id, flow_id = family
    if user_id is None or not await flow_repo.get_plan(
        db, org_id=org_id, flow_id=flow_id
    ):
        return
    await enqueue(
        db,
        task=REPORT_TASK,
        org_id=org_id,
        kind="coach.plan_report",
        task_kwargs={
            "org_id": str(org_id),
            "user_id": str(user_id),
            "run_id": str(top_id),
        },
    )


async def _report_children(db: AsyncSession, *, org_id: UUID, run_id: UUID) -> None:
    """One line per for_each parent, never one per child: posted by whichever run of the family
    ends last, if any started run failed (a resume that ends the family again says it again)."""
    found = await flow_repo.failed_children(db, org_id=org_id, run_id=run_id)
    if found is None:
        return
    parent_id, user_id, name, failed, total = found
    await inbox.post(
        db,
        org_id=org_id,
        user_id=user_id,
        kind="run_failed",
        params={
            "name": name,
            "code": "children_failed",
            "failed": failed,
            "total": total,
        },
        link=f"/automations/runs/{parent_id}",
    )


def _log_end(run_id: UUID, began: float, status: str | None = None) -> None:
    """One metadata-only line per run (ids and timing, never content) for dashboards and alerts."""
    logger.info(
        "flow_run_ended",
        extra={
            "run_id": str(run_id),
            "outcome": status or "stopped",
            "duration_ms": int((time.monotonic() - began) * 1000),
        },
    )


def _label(node: Any) -> tuple[str, str | None]:
    """(node type, tool id): what a step's live event is titled with."""
    return node.type, getattr(node, "tool", None)


async def _fail(
    db: AsyncSession,
    run: FlowRun,
    at: tuple[FlowRunStep, Any] | None,
    code: str,
    *,
    attempt: int | None = None,
) -> NoReturn:
    """End the run as failed at ``at`` (a step and its node). With the ``attempt`` of a claimed
    step, a worker that lost that step (resumed and claimed again under it) records nothing."""
    org_id, run_id = run.org_id, run.id  # a rollback expires the ORM rows
    step_id = at[0].id if at is not None else None
    label = _label(at[1]) if at is not None else ("step", None)
    await db.rollback()
    if step_id is not None and not await flow_repo.set_step(
        db, org_id=org_id, step_id=step_id, label=label,
        only_if=None if attempt is None else ("running",), attempt=attempt,
        status="failed", error_code=code,
    ):  # fmt: skip
        await db.rollback()
        raise _Stop
    await flow_repo.finish_run(
        db, org_id=org_id, run_id=run_id, status="failed", error_code=code
    )
    await report(db, org_id=org_id, run_id=run_id)
    await db.commit()
    raise _Stop


async def _room_to_pause(
    db: AsyncSession,
    run: FlowRun,
    nodes: dict[UUID, Any],
    status: dict[UUID, str],
) -> None:
    """A fresh run that will have to park, with no place left to park, fails before it pays for
    anything (scheduled research would otherwise pay every time while reviews pile up)."""
    if any(s != "pending" for s in status.values()):
        return
    if not any(
        isinstance(n, g.ToolNode) and registry.get(n.tool).pauses
        for n in nodes.values()
    ):
        return
    waiting = await flow_repo.count_waiting_runs(db, org_id=run.org_id)
    if waiting >= flow_repo.MAX_WAITING_RUNS_PER_ORG:
        await _fail(db, run, None, "too_many_waiting")


async def _advance(
    db: AsyncSession,
    llm: LLMGateway,
    kit: tools.ToolKit,
    *,
    org_id: UUID,
    run_id: UUID,
) -> tuple[dict[str, Any], bool]:
    """The result, and whether the run has nothing to tell: a schedule started it and no branch
    reached a Result ("only if the price is under 300", ADR 0085)."""
    run, graph, agents, steps, order = await _load_run(db, org_id=org_id, run_id=run_id)
    nodes = {n.id: n for n in graph.nodes}
    incoming: dict[UUID, list[g.Edge]] = {n: [] for n in nodes}
    for e in graph.edges:
        incoming[e.to].append(e)

    status: dict[UUID, str] = {nid: s.status for nid, s in steps.items()}
    outputs: dict[UUID, dict[str, Any]] = {
        nid: s.output or {} for nid, s in steps.items() if s.status == "done"
    }
    await _room_to_pause(db, run, nodes, status)
    started = time.monotonic()
    budget = time_budget(nodes, agents)
    result: dict[str, Any] = {}
    scheduled = run.trigger == "schedule"

    for nid in order:
        node, step = nodes[nid], steps[nid]
        if status[nid] == "done":
            if isinstance(node, g.OutputNode):
                result = outputs[nid]
            continue
        if status[nid] == "skipped":
            continue
        if status[nid] == "waiting":  # the run was woken: this wait is over
            output = {"value": (step.output or {}).get("value", "")}
            await flow_repo.set_step(
                db, org_id=org_id, step_id=step.id, label=_label(node), only_if=("waiting",),
                status="done", output=output, finished_at=func.now(),
            )  # fmt: skip
            await db.commit()
            status[nid], outputs[nid] = "done", output
            continue
        await db.refresh(run)  # a cancel may have landed since the last step
        if run.status != "running":
            raise _Stop
        pauses = isinstance(node, g.ToolNode) and registry.get(node.tool).pauses
        # only a step that spends time is refused: parking costs nothing, and a finished result
        # must still reach its Result step
        spends = isinstance(node, (g.AgentNode, g.ToolNode)) and not pauses
        if spends and time.monotonic() - started > budget:
            await _fail(db, run, None, "run_timeout")

        await flow_repo.touch_run(db, org_id=org_id, run_id=run_id)
        active = [e for e in incoming[nid] if inputs.is_active(e, status, outputs)]
        # An edge from a Condition's "if yes / if no" exit is a gate: a step with gates runs only
        # if one of them was taken. Without a gate, a step is skipped when nothing reaches it.
        gates = [e for e in incoming[nid] if e.from_.port in ("true", "false")]
        if incoming[nid] and (
            not active or (gates and not any(e in active for e in gates))
        ):
            await _skip(db, org_id, step, status, nid)
            continue

        try:
            values = await inputs.gather(
                db, node, incoming[nid], active, outputs,
                org_id=org_id, run_id=run_id, nid=nid,
            )  # fmt: skip
        except AppError as exc:
            await _fail(db, run, (step, node), exc.code)

        # A step whose required input comes only from a branch that was not taken has nothing to
        # work on: it is skipped like the branch, not failed.
        if incoming[nid] and any(
            req and name not in values for name, req in g.input_names(node, agents)
        ):
            await _skip(db, org_id, step, status, nid)
            continue

        if isinstance(node, g.ToolNode) and pauses:
            try:
                await tool_step.park(db, run, step, node, values)
            except AppError as exc:
                await _fail(db, run, (step, node), exc.code)
            raise _Stop

        output = await _execute_step(
            db, llm, kit, run, step, node, agents, values, org_id=org_id, run_id=run_id,
            given=agent_step.given_addresses(run, nodes, outputs),
            scope=tuple(map(str, graph.scope)),
        )  # fmt: skip
        status[nid], outputs[nid] = "done", output
        if isinstance(node, g.OutputNode):
            result = output
    ends = [nid for nid, n in nodes.items() if isinstance(n, g.OutputNode)]
    quiet = bool(ends) and all(status[nid] == "skipped" for nid in ends)
    return result, quiet and scheduled


async def _load_run(
    db: AsyncSession, *, org_id: UUID, run_id: UUID
) -> tuple[
    FlowRun, g.Graph, dict[UUID, g.AgentInfo], dict[UUID, FlowRunStep], list[UUID]
]:
    """The claimed run, its pinned graph and helpers, its step rows, and the execution order."""
    run = await flow_repo.get_run(db, org_id=org_id, run_id=run_id)
    assert run is not None  # claimed a moment ago
    version = await flow_repo.get_flow_version_by_id(
        db, org_id=org_id, version_id=run.flow_version_id
    )
    assert version is not None
    graph = g.Graph.model_validate(version.graph)
    agents = await load_agents(db, org_id=org_id, graph=graph)
    nodes = {n.id: n for n in graph.nodes}
    steps = {
        s.node_id: s
        for s in await flow_repo.list_steps(db, org_id=org_id, run_id=run_id)
    }
    order = g.topological(graph)
    if order is None or set(steps) != set(nodes):
        await _fail(db, run, None, "invalid_flow")
    return run, graph, agents, steps, order


async def _skip(
    db: AsyncSession,
    org_id: UUID,
    step: FlowRunStep,
    status: dict[UUID, str],
    nid: UUID,
) -> None:
    await flow_repo.set_step(
        db, org_id=org_id, step_id=step.id, label=("step", None), status="skipped"
    )  # skipped: no live event
    status[nid] = "skipped"
    await db.commit()


async def _execute_step(
    db: AsyncSession,
    llm: LLMGateway,
    kit: tools.ToolKit,
    run: FlowRun,
    step: FlowRunStep,
    node: Any,
    agents: dict[UUID, g.AgentInfo],
    values: dict[str, str],
    *,
    org_id: UUID,
    run_id: UUID,
    given: str,
    scope: tuple[str, ...],
) -> dict[str, Any]:
    """Claim the step, run it, store its output. Raises ``_Stop`` if another worker has it. Every
    write checks this claim's ``attempt``: a worker that lost the step changes nothing."""
    attempt = await flow_repo.claim_step(
        db, org_id=org_id, step_id=step.id, label=_label(node)
    )
    if attempt is None:
        raise _Stop  # another worker holds it
    await db.commit()

    try:
        output, model, latency = await _run_node(
            db, llm, kit, run, step, node, agents, values, attempt, given, scope
        )
    except AppError as exc:
        await _fail(db, run, (step, node), exc.code, attempt=attempt)
    if not await flow_repo.set_step(
        db, org_id=org_id, step_id=step.id, label=_label(node), only_if=("running",),
        attempt=attempt,
        status="done", output=output, model=model, latency_ms=latency, finished_at=func.now(),
    ):  # fmt: skip
        await db.rollback()
        raise _Stop
    await flow_repo.touch_run(db, org_id=org_id, run_id=run_id)
    await db.commit()
    return output


async def _run_node(
    db: AsyncSession,
    llm: LLMGateway,
    kit: tools.ToolKit,
    run: FlowRun,
    step: FlowRunStep,
    node: Any,
    agents: dict[UUID, g.AgentInfo],
    values: dict[str, str],
    attempt: int,
    given: str,
    scope: tuple[str, ...],
) -> tuple[dict[str, Any], str | None, int | None]:
    """Runs one claimed step; a failure is raised as an ``AppError`` code."""
    match node:
        case g.InputNode():
            return (
                {f.name: str(run.inputs.get(f.name, "")) for f in node.fields},
                None,
                None,
            )
        case g.OutputNode():
            return {f.name: values.get(f.name, "") for f in node.fields}, None, None
        case g.TransformNode():
            return {"text": g.apply_transform(node, values.get("text", ""))}, None, None
        case g.ConditionNode():
            try:
                holds = g.condition_holds(node, values.get("value", ""))
            except ValueError:
                raise AppError(code="condition_invalid") from None
            return {"value": values.get("value", ""), "branch": holds}, None, None
        case g.AgentNode():
            trace = agent_step.tracer(
                db,
                org_id=run.org_id,
                run_id=run.id,
                step_id=step.id,
                attempt=attempt,
            )
            try:
                return await agent_step.run_agent(
                    db, llm, run, node, agents, values, trace, given, scope
                )
            except agent_step.StepLost:
                raise _Stop from None
        case g.ToolNode():
            return await tool_step.run_tool(
                db, llm, kit, run, step, node, values, scope
            )
    raise AppError(code="unknown_node")
