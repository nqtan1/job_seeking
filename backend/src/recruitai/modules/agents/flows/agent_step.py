"""An agent step of a flow run (ADR 0031) and its trace (ADR 0045): each step event is appended to
the step row as it happens, in its own short transaction, and only for the claim that owns the
step. Failures are raised as ``AppError`` codes; the engine records them."""

import json
import logging
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.compress import fit
from recruitai.ai.gateway import LLMGateway
from recruitai.ai.prompts import helper, research
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.errors import AppError
from recruitai.core.step_events import Emitter, OnEvent, StepEvent
from recruitai.modules.agents.blocks.research import lessons_block
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as flow_repo
from recruitai.modules.agents.flows.models import FlowRun
from recruitai.modules.agents.helpers import runner, service
from recruitai.modules.agents.helpers.schemas import EXTRA_INPUT, READ_PAGE

logger = logging.getLogger(__name__)


class StepLost(Exception):
    """This claim no longer owns a running step (another worker took it, or it failed): the step
    stops at its next event, so a lost worker stops paying for model calls."""


def tracer(
    db: AsyncSession, *, org_id: UUID, run_id: UUID, step_id: UUID, attempt: int
) -> OnEvent:
    """Store each event at once and commit, so the run page sees it while the step runs and no
    transaction stays open across the next model call. It also moves the run: a long step that
    is working is never resumed or swept as stuck."""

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
        await flow_repo.touch_run(db, org_id=org_id, run_id=run_id)
        await db.commit()

    return on_event


def given_addresses(
    run: FlowRun, nodes: dict[UUID, Any], outputs: dict[UUID, dict[str, Any]]
) -> str:
    """The text whose web addresses an agent of this run may open (ADR 0069): what the person
    started the run with, the source lists code wrote and the pages read. Never a text a model
    wrote: a hostile page could have made it write an address that carries the person's data."""
    # a run started by another flow may have been filled in by one of its agents
    texts = [] if run.parent_run_id else [str(v) for v in run.inputs.values()]
    for nid, out in outputs.items():
        if isinstance(nodes[nid], g.ToolNode):
            page = nodes[nid].tool == READ_PAGE
            texts.append(str(out.get("text" if page else "sources", "")))
    return "\n".join(texts)


async def run_agent(
    db: AsyncSession,
    llm: LLMGateway,
    run: FlowRun,
    node: g.AgentNode,
    agents: dict[UUID, g.AgentInfo],
    values: dict[str, str],
    on_event: OnEvent,
    given: str,
    scope: tuple[str, ...],
) -> tuple[dict[str, Any], str | None, int | None]:
    info = agents.get(node.agent_version_id)
    if info is None or info.agent_id != node.agent_id:
        raise AppError(code="agent_unavailable")
    first = await _once(
        db, llm, run, node.agent_id, info, values, on_event, given, scope
    )
    if node.reviewer_id is None:
        return first
    return await _team(
        db,
        llm,
        run,
        node,
        node.reviewer_id,
        info,
        values,
        first,
        on_event,
        given,
        scope,
    )


APPROVED = "APPROVED"
BUDGET = 30_000  # characters of a request or an answer handed to the other agent (more: condensed)
FEEDBACK = 4_000


def text_of(result: dict[str, Any]) -> str:
    """An agent's answer as text for the other one (a text answer as is, fields as JSON)."""
    text = result.get("text")
    return text if isinstance(text, str) else json.dumps(result, ensure_ascii=False)


async def _team(
    db: AsyncSession,
    llm: LLMGateway,
    run: FlowRun,
    node: g.AgentNode,
    reviewer_id: UUID,
    worker: g.AgentInfo,
    values: dict[str, str],
    first: tuple[dict[str, Any], str | None, int | None],
    on_event: OnEvent,
    given: str,
    scope: tuple[str, ...],
) -> tuple[dict[str, Any], str | None, int | None]:
    """Team review: the reviewer reads the answer; ``APPROVED`` ends it, anything else is feedback
    the worker answers again with. After the last round the latest answer goes on as it is (a
    ``review`` step after this one puts it in front of the person). Of the reviewer's own
    steps only its tool calls (the pages it opened) are traced; each round is one summary event."""
    try:
        boss, version = await service.get_detail(
            db, org_id=run.org_id, agent_id=reviewer_id
        )
    except AppError:
        raise AppError(code="agent_unavailable") from None
    if boss.archived_at is not None:
        raise AppError(code="agent_unavailable")
    judge = g.AgentInfo(
        spec=service.spec_of(version), agent_id=boss.id, version=version.version
    )
    emit = Emitter(on_event)

    async def tools_only(event: StepEvent) -> None:
        if event.kind == "tool" and on_event is not None:
            await on_event(event)

    rounds = node.rounds or 2
    result, model, ms = first
    asked = await fit(
        llm, "\n".join(f"{k}: {v}" for k, v in values.items()),
        budget=BUDGET, purpose="a request given to an agent, which a reviewer reads",
    )  # fmt: skip
    for n in range(1, rounds + 1):
        answer = await fit(
            llm, text_of(result), budget=BUDGET,
            purpose="the answer of an agent, which a reviewer checks against the request",
        )  # fmt: skip
        brief = (
            "You review the answer of another agent. Start your reply with APPROVED if it fully "
            "does what was asked; otherwise list what to change, specifically.\n\n"
            f"WHAT WAS ASKED:\n{asked}\n\nTHE ANSWER:\n{answer}"
        )
        names = [i.name for i in judge.spec.inputs] or [EXTRA_INPUT]
        verdict, _, took = await _once(
            db,
            llm,
            run,
            boss.id,
            judge,
            dict.fromkeys(names, brief),
            tools_only,
            given,
            scope,
        )
        ms = (ms or 0) + (took or 0)
        # alive: a long review is not stuck
        await flow_repo.touch_run(db, org_id=run.org_id, run_id=run.id)
        await db.commit()
        feedback = text_of(
            verdict
        )  # in full: it is the one thing the worker must act on
        done = feedback.lstrip().upper().startswith(APPROVED)
        await emit(
            "tool", "done", tool="team_review",
            detail=f"{n}/{rounds}: "
            + ("approved" if done else feedback[:250])
            + (" (not approved: the latest answer goes on)" if not done and n == rounds else ""),
        )  # fmt: skip
        if done or n == rounds:
            break
        notes = await fit(
            llm, feedback, budget=FEEDBACK, purpose="a reviewer's feedback on an answer"
        )
        # the last answer in full (it is what gets revised): condensed only past the budget
        last = await fit(
            llm,
            text_of(result),
            budget=BUDGET,
            purpose="an answer an agent must revise",
        )
        again = {
            **values,
            EXTRA_INPUT: (
                f"{values.get(EXTRA_INPUT, '')}\nYour reviewer asked for changes to your last "
                f"answer:\n{notes}\n\nYour last answer:\n{last}"
            ),
        }
        result, model, took = await _once(
            db, llm, run, node.agent_id, worker, again, on_event, given, scope
        )
        ms += took or 0
    return result, model, ms


async def _once(
    db: AsyncSession,
    llm: LLMGateway,
    run: FlowRun,
    agent_id: UUID,
    info: g.AgentInfo,
    values: dict[str, str],
    on_event: OnEvent,
    given: str,
    scope: tuple[str, ...],
) -> tuple[dict[str, Any], str | None, int | None]:
    """One run of one agent version (the step's model calls, tools and trace)."""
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
            feature=helper.feature(agent_id, info.version, info.spec.model_tier),
            tools=runner.usable(info.spec, get_settings(), job=run.job_id is not None),
            use=service.tool_use(
                db,
                llm,
                org_id=run.org_id,
                user_id=run.user_id,
                job_id=run.job_id,
                agent_id=agent_id,
                scope=scope,
            ),
            on_event=on_event,
            given=given,
        )
    except (AppError, StepLost):
        raise
    except Exception as exc:  # noqa: BLE001  (a safe code, never exception text)
        logger.error("helper step failed", extra={"error_type": type(exc).__name__})
        raise AppError(code="step_failed") from None
    return outcome.result, outcome.model, outcome.latency_ms
