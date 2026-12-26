"""Draft a flow from one sentence (ADR 0048): one structured model call picks a plan among the
steps the user already has (blocks, their agents, the job hunter starter); the server builds and
saves the graph. The draft is never run or scheduled here: a schedule read from the sentence is
only returned as a suggestion."""

import re
from dataclasses import dataclass
from itertools import pairwise
from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway, TextPart
from recruitai.ai.prompts.flow_draft import MESSAGE, PROMPT_VERSION, SYSTEM_PROMPT
from recruitai.ai.text import fence
from recruitai.config import Settings
from recruitai.core import tools as registry
from recruitai.core.errors import ValidationFailed
from recruitai.modules.agents.flows import engine, starters
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import service as flows
from recruitai.modules.agents.flows.models import Flow, FlowVersion
from recruitai.modules.agents.flows.schemas import (
    MAX_DRAFT_CHARS,
    DraftPlan,
    DraftSchedule,
    FlowCreate,
)
from recruitai.modules.agents.helpers import service as helpers

NOTE = "drafted from a sentence"
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


@dataclass(frozen=True)
class Draft:
    flow: Flow
    version: FlowVersion
    inputs: dict[str, str]
    schedule: DraftSchedule | None


def _blocks(settings: Settings) -> dict[str, registry.Tool]:
    """Blocks a draft may use: on, a flow step, and needing no setting the plan cannot give
    (``for_each`` needs a flow, ``wait`` a duration; ``review`` waits for the person, so it stays)."""
    return {
        t.id: t
        for t in registry.all().values()
        if not (t.chat_only or t.starts_runs or (t.pauses and t.id != "review"))
        and (t.flag is None or getattr(settings, t.flag))
    }


def _catalogue(blocks: dict[str, registry.Tool], agents: dict[str, str]) -> str:
    lines = [
        f"- {t.id}: takes {', '.join(n for n, _ in t.inputs) or 'nothing'}; "
        f"gives {', '.join(t.outputs)}"
        for t in blocks.values()
    ]
    # agent names are the user's text: fenced like the sentence
    lines += [
        f"- {aid}: the user's agent “{fence(name)}”" for aid, name in agents.items()
    ]
    return "\n".join(lines)


class Timed(Protocol):
    cadence: Literal["none", "hourly", "daily", "weekly"]
    at_time: str
    weekday: int | None


def _schedule(plan: Timed) -> DraftSchedule | None:
    if plan.cadence == "none":
        return None
    if plan.cadence == "hourly":
        return DraftSchedule(cadence="hourly", at_time=None, weekday=None)
    at = plan.at_time if _TIME.match(plan.at_time) else "08:00"
    weekday = None
    if plan.cadence == "weekly":
        weekday = plan.weekday if plan.weekday in range(7) else 0
    return DraftSchedule(cadence=plan.cadence, at_time=at, weekday=weekday)


def _maps(outputs: list[str], inputs: list[tuple[str, bool]]) -> list[tuple[str, str]]:
    """Feed the next step's required inputs (else its first one) from the previous step: the
    output of the same name, else the first output. The user reviews and rewires."""
    wanted = [n for n, required in inputs if required] or [n for n, _ in inputs][:1]
    if not outputs:
        return []
    return [(n, "{{%s}}" % (n if n in outputs else outputs[0])) for n in wanted]


def _field(name: str) -> dict[str, Any]:
    return {"name": name, "label": name.replace("_", " ").capitalize()}


async def _linear(
    db: AsyncSession, org_id: UUID, steps: list[dict[str, Any]]
) -> g.Graph:
    """Input -> steps -> Output, each step fed by the one before."""
    nodes = [
        {**s, "id": uuid4(), "position": {"x": 280 * (i + 1), "y": 100}}
        for i, s in enumerate(steps)
    ]
    partial = g.Graph.model_validate({"nodes": nodes})
    agents = await engine.load_agents(db, org_id=org_id, graph=partial)
    middle = partial.nodes
    first_in = g.input_names(middle[0], agents)
    start = next(
        (n for n, req in first_in if req), first_in[0][0] if first_in else "text"
    )
    outs = g.output_names(middle[-1], agents)[:6] or ["result"]
    start_node = {"id": uuid4(), "type": "input", "fields": [_field(start)]}
    end_node = {
        "id": uuid4(), "type": "output", "fields": [_field(o) for o in outs],
        "position": {"x": 280 * (len(nodes) + 1), "y": 100},
    }  # fmt: skip
    chain = [start_node, *nodes, end_node]
    edges = []
    for i, (src, dst) in enumerate(pairwise(chain)):
        src_out = [start] if i == 0 else g.output_names(middle[i - 1], agents)
        dst_in = (
            [(o, False) for o in outs]
            if dst is end_node
            else g.input_names(middle[i], agents)
        )
        edges.append({
            "id": uuid4(), "from": {"node": src["id"]}, "to": dst["id"],
            "map": [{"input": k, "value": v} for k, v in _maps(src_out, dst_in)],
        })  # fmt: skip
    return g.Graph.model_validate({"nodes": chain, "edges": edges})


async def _step(
    db: AsyncSession, org_id: UUID, step: str, blocks: dict[str, Any], agents: set[str]
) -> dict[str, Any]:
    if step in blocks:
        return {"type": "tool", "tool": step}
    if step in agents:
        agent, version = await helpers.get_detail(
            db, org_id=org_id, agent_id=UUID(step)
        )
        return {"type": "agent", "agent_id": agent.id, "agent_version_id": version.id}
    raise ValidationFailed(
        "The draft used a step that does not exist.", code="unknown_block"
    )


async def draft_flow(
    db: AsyncSession, llm: LLMGateway, settings: Settings, *, org_id: UUID, text: str
) -> Draft:
    """One model call (counted like any other; a paid call is never retried), then a saved flow."""
    blocks = _blocks(settings)
    agents = {
        str(a.id): a.name for a, _ in await helpers.list_agents(db, org_id=org_id)
    }
    sentence = fence(" ".join(text.split())[:MAX_DRAFT_CHARS])
    message = MESSAGE.format(steps=_catalogue(blocks, agents), sentence=sentence)
    plan = await llm.generate(
        schema=DraftPlan, system=SYSTEM_PROMPT, parts=[TextPart(message)],
        feature=PROMPT_VERSION,
    )  # fmt: skip
    schedule = _schedule(plan)
    query = registry.one_line(plan.query)[:200]
    if plan.kind == "job_search" and query:
        flow, version = await starters.install_job_hunter(db, org_id=org_id)
        return Draft(flow, version, {"query": query}, schedule)
    if not plan.steps:
        raise ValidationFailed("Say what the flow should do.", code="draft_empty")
    steps = [await _step(db, org_id, s, blocks, set(agents)) for s in plan.steps]
    name = registry.one_line(plan.name)[:80] or "New flow"
    flow, version = await flows.create_flow(
        db,
        org_id=org_id,
        data=FlowCreate(
            name=name,
            description=registry.one_line(text)[:200],
            graph=await _linear(db, org_id, steps),
            note=NOTE,
        ),
    )
    return Draft(flow, version, {}, schedule)
