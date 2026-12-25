"""A tool step of a flow run (ADR 0031-0037): an action block, a fan-out, or a wait or review that
parks the run. Failures are raised as ``AppError`` codes; the engine records them."""

import json
import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.config import get_settings
from recruitai.core import inbox
from recruitai.core import tools as registry
from recruitai.core.errors import AppError
from recruitai.modules.agents.blocks import tools
from recruitai.modules.agents.blocks.errors import ToolFailed
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as flow_repo
from recruitai.modules.agents.flows.models import FlowRun, FlowRunStep

logger = logging.getLogger(__name__)


async def park(
    db: AsyncSession,
    run: FlowRun,
    step: FlowRunStep,
    node: g.ToolNode,
    values: dict[str, str],
) -> None:
    """Stop without a worker or a transaction: the step and the run say "waiting", all in one
    commit. A wait step also schedules the job that wakes the run; a review step has no
    ``wake_at``, so only a decision wakes it (ADR 0052), and the user is told. Returning means
    the run stopped here (parked, or a cancel landed first)."""
    # Lazy on purpose: engine imports this module.
    from recruitai.modules.agents.flows.engine import enqueue_run

    org_id, run_id, user_id = run.org_id, run.id, run.user_id
    flow_id = run.flow_id
    if user_id is None:
        raise ToolFailed()
    await flow_repo.lock_org_runs(db, org_id=org_id)
    if (
        await flow_repo.count_waiting_runs(db, org_id=org_id)
        >= flow_repo.MAX_WAITING_RUNS_PER_ORG
    ):
        raise AppError(code="too_many_waiting")
    output = {"value": values.get("value", "")}
    wake_at = None
    if node.tool == "review":
        output |= {"instructions": values.get("instructions", ""), "kind": "review"}
    else:
        assert node.minutes is not None  # validated with the node
        wake_at = datetime.now(UTC) + timedelta(minutes=node.minutes)
        output["wake_at"] = wake_at.isoformat()
    await flow_repo.set_step(
        db,
        org_id=org_id,
        step_id=step.id,
        label=("tool", node.tool),
        status="waiting",
        output=output,
        started_at=func.now(),
    )
    if not await flow_repo.set_run(
        db,
        org_id=org_id,
        run_id=run_id,
        only_if=("running",),
        status="waiting",
        wake_at=wake_at,
    ):
        await db.rollback()  # a cancel landed first: leave no waiting step behind
        return
    if wake_at is None:
        flow = await flow_repo.get_flow(db, org_id=org_id, flow_id=flow_id)
        assert flow is not None  # the run's own flow
        await inbox.post(
            db,
            org_id=org_id,
            user_id=user_id,
            kind="review_needed",
            params={"flow_name": flow.name, "run_id": str(run_id)},
            link=f"/automations/runs/{run_id}",
        )
    else:
        await enqueue_run(
            db, org_id=org_id, user_id=user_id, run_id=run_id, schedule_at=wake_at
        )
    await db.commit()


async def run_tool(
    db: AsyncSession,
    llm: LLMGateway,
    kit: tools.ToolKit,
    run: FlowRun,
    step: FlowRunStep,
    node: g.ToolNode,
    values: dict[str, str],
    scope: tuple[str, ...],
) -> tuple[dict[str, Any], str | None, int | None]:
    began = time.monotonic()
    try:
        spec = registry.get(node.tool)
        if spec.flag and not getattr(get_settings(), spec.flag):
            raise AppError(code="tool_off")  # its pack was switched off
        if spec.starts_runs and run.trigger == "flow":
            # one level only, before any cap use
            raise AppError(code="nested_not_allowed")
        caps = spec.cap
        if caps is not None:  # an outside effect: at most once per step, capped per day
            if run.user_id is None:
                raise ToolFailed()
            verdict = await flow_repo.claim_effect(
                db,
                org_id=run.org_id,
                user_id=run.user_id,
                run_id=run.id,
                node_id=step.node_id,
                kind=node.tool,
                daily_cap=caps.user,
                global_cap=caps.everyone,
                once=caps.once,
            )
            if verdict == "capped":
                raise AppError(code="daily_limit")
            if (
                verdict == "done"
            ):  # a resumed step: it already happened, do not repeat it
                await (
                    db.commit()
                )  # frees the lock; a rollback would expire every loaded row
                return {"status": "already done"}, None, 0
        output = (
            await _fan_out(db, run, node, values)
            if spec.starts_runs
            else await tools.run_tool(db, llm, kit, run, node, values, scope)
        )
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001  (a safe code, never exception text)
        logger.error("tool step failed", extra={"error_type": type(exc).__name__})
        raise ToolFailed() from None
    return output, None, int((time.monotonic() - began) * 1000)


async def _fan_out(
    db: AsyncSession, run: FlowRun, node: g.ToolNode, values: dict[str, str]
) -> dict[str, str]:
    """Start one run of another flow per item; this step is done once they are queued."""
    # Lazy on purpose: flows.runs imports the engine, which imports this module.
    from recruitai.modules.agents.flows import runs as flow_runs

    if node.flow_id is None:
        raise ToolFailed()
    try:
        items = json.loads(values.get("items") or "[]")
    except ValueError as exc:
        raise ToolFailed() from exc
    if not (
        isinstance(items, list)
        and len(items) <= tools.MAX_FAN_OUT
        and all(
            isinstance(i, dict)
            and all(isinstance(k, str) and isinstance(v, str) for k, v in i.items())
            for i in items
        )
    ):
        raise ToolFailed()
    await db.commit()  # nothing held open while the runs are queued
    runs = await flow_runs.fan_out(
        db,
        parent=run,
        flow_id=node.flow_id,
        items=items,
        daily_quota=get_settings().ai_daily_quota_per_user,
    )
    return {"started": str(len(runs)), "text": "\n".join(str(r.id) for r in runs)}
