"""A higher agent reviews a step of another agent (ADR 0066): when an agent with a reviewer
waits for approval, the reviewer reads the step and approves, rejects or hands it to the person.
The rules live in ``helpers.reviewer_of`` (never ``PERSON_ONLY`` tools, never above the reviewer's
own level). Approving is the person's own path (``review``): who decided stays on the step, the
person's caps and permissions still decide, and any doubt or failure leaves it waiting for them."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.compress import fit
from recruitai.ai.gateway import LLMGateway, Part, TextPart, generate_retrying_invalid
from recruitai.ai.prompts.language import with_language
from recruitai.ai.prompts.review_step import FEATURE, SYSTEM
from recruitai.ai.text import fence
from recruitai.config import get_settings
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError
from recruitai.core.tools import Tool
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.agents.helpers.models import Agent
from recruitai.modules.identity import service as identity
from recruitai.modules.work import loop, review
from recruitai.modules.work import repository as repo
from recruitai.modules.work.context import clip, step_line
from recruitai.modules.work.models import WorkSession


class Verdict(BaseModel):
    thought: str = Field("", max_length=1_200)
    decision: Literal["approve", "reject", "escalate"]
    note: str = Field("", max_length=300)


def _block(name: str, text: str) -> TextPart:
    return TextPart(f'<data name="{name}">\n{fence(text)}\n</data>')


async def decide(
    db: AsyncSession, llm: LLMGateway, *, org_id: UUID, session_id: UUID
) -> None:
    """The reviewer's decision on the session's waiting step (the task's body). Nothing to do when
    the person got there first; anything but a clear approve or reject goes to the person."""
    try:
        session, current = await review.waiting(
            db, org_id=org_id, session_id=session_id
        )
    except review.SessionNotWaiting:
        return
    plan = loop.Next.model_validate(current.plan)
    tool = (await loop.offered(db, org_id, get_settings())).get(plan.tool)
    boss = (
        await helpers.reviewer_of(
            db, org_id=org_id, agent_id=session.agent_id, tool=tool
        )
        if tool
        else None
    )
    verdict = await _ask(db, llm, session, plan, boss, tool) if boss and tool else None
    if boss is None or verdict is None or verdict.decision == "escalate":
        await loop.tell_review(db, session)
        await db.commit()
    elif verdict.decision == "approve":
        await review.approve(
            db, org_id=org_id, user_id=session.user_id, session_id=session_id,
            by=f"agent:{boss.id}",
        )  # fmt: skip
    else:
        await review.reject(
            db, org_id=org_id, session_id=session_id,
            note=f"{boss.name}: {verdict.note or 'rejected'}",
        )  # fmt: skip


async def hand_over(db: AsyncSession, *, org_id: UUID, session_id: UUID) -> None:
    """The reviewer could not decide: tell the person their step waits."""
    await db.rollback()
    await bind_org(db, org_id)
    session = await repo.get_session(db, org_id=org_id, session_id=session_id)
    if session is not None and session.status == "waiting":
        await loop.tell_review(db, session)
        await db.commit()


async def _ask(
    db: AsyncSession,
    llm: LLMGateway,
    session: WorkSession,
    plan: loop.Next,
    boss: Agent,
    tool: Tool,
) -> Verdict | None:
    """One model call as the reviewer agent: its instructions, the request and the step."""
    org = session.org_id
    _, version = await helpers.get_detail(db, org_id=org, agent_id=boss.id)
    said = await repo.messages(db, org_id=org, work_id=session.work_id)
    earlier = [
        s
        for s in await repo.steps(db, org_id=org, session_id=session.id)
        if s.state == "ok"
    ]
    found = await fit(
        llm, "\n\n".join(step_line(s) for s in earlier) or "(nothing yet)", budget=12_000,
        purpose="the steps an agent has taken so far, which a reviewer reads to check its next step",
    )  # fmt: skip
    asked = "\n".join(f"{a.name}: {clip(a.value, 600)}" for a in plan.inputs)
    parts: list[Part] = [
        _block("reviewer instructions", clip(version.instructions, 3_000)),
        _block(
            "messages", "\n".join(f"[{m.role}] {clip(m.text, 600)}" for m in said[-8:])
        ),
        _block("step", f"tool: {tool.id}\n{tool.description}\ninputs:\n{asked}"),
        _block("the agent's reasoning", clip(plan.thought, 1_200)),
        _block("what the agent found so far", found),
        TextPart("Decide."),
    ]
    system = with_language(SYSTEM, await identity.user_language(db, session.user_id))
    await db.commit()  # nothing held open across the model call
    try:
        return await generate_retrying_invalid(
            llm, schema=Verdict, system=system, parts=parts, feature=FEATURE
        )
    except AppError:
        return None  # quota or outage: the person decides
