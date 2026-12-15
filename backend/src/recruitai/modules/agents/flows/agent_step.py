"""An agent step of a flow run (ADR 0031) and its trace (ADR 0045): each step event is appended to
the step row as it happens, in its own short transaction, and only for the claim that owns the
step. Failures are raised as ``AppError`` codes; the engine records them."""

import logging
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.ai.prompts import helper, research
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.errors import AppError
from recruitai.core.step_events import OnEvent, StepEvent
from recruitai.modules.agents.blocks.research import lessons_block
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as flow_repo
from recruitai.modules.agents.flows.models import FlowRun
from recruitai.modules.agents.helpers import runner, service

logger = logging.getLogger(__name__)


class StepLost(Exception):
    """This claim no longer owns a running step (another worker took it, or it failed): the step
    stops at its next event, so a lost worker stops paying for model calls."""


def tracer(db: AsyncSession, *, org_id: UUID, step_id: UUID, attempt: int) -> OnEvent:
    """Store each event at once and commit, so the run page sees it while the step runs and no
    transaction stays open across the next model call."""

    async def on_event(event: StepEvent) -> None:
        if not await flow_repo.append_step_event(
            db,
            org_id=org_id,
            step_id=step_id,
            attempt=attempt,
            event=event.model_dump(exclude_none=True),
        ):
            await db.rollback()
            raise StepLost
        await db.commit()

    return on_event


async def run_agent(
    db: AsyncSession,
    llm: LLMGateway,
    run: FlowRun,
    node: g.AgentNode,
    agents: dict[UUID, g.AgentInfo],
    values: dict[str, str],
    on_event: OnEvent,
) -> tuple[dict[str, Any], str | None, int | None]:
    info = agents.get(node.agent_version_id)
    if info is None or info.agent_id != node.agent_id:
        raise AppError(code="agent_unavailable")
    try:
        context = await service.context_for(
            db, org_id=run.org_id, spec=info.spec, job_id=run.job_id
        )
        which = {"flow_id": str(run.flow_id)}  # what the user said about earlier runs
        call = registry.Call(db, llm, run.org_id, run.user_id, run.job_id, which)
        past = await registry.read("lessons", call)
        if block := lessons_block((past or {}).get("lessons")):
            context[research.LESSONS_BLOCK] = block
        await db.commit()  # nothing held open across the model call
        outcome = await runner.run(
            llm,
            info.spec,
            values=values,
            context=context,
            feature=helper.feature(node.agent_id, info.version, info.spec.model_tier),
            tools=runner.usable(info.spec, get_settings(), job=run.job_id is not None),
            use=service.tool_use(
                db,
                llm,
                org_id=run.org_id,
                user_id=run.user_id,
                job_id=run.job_id,
                agent_id=node.agent_id,
            ),
            on_event=on_event,
        )
    except (AppError, StepLost):
        raise
    except Exception as exc:  # noqa: BLE001  (a safe code, never exception text)
        logger.error("helper step failed", extra={"error_type": type(exc).__name__})
        raise AppError(code="step_failed") from None
    return outcome.result, outcome.model, outcome.latency_ms
