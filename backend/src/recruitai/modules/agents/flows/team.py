"""A flow as a team to chat with (ADR 0070): who can be asked, what the flow does, and one agent's
answer to one task. The chat (``modules/coach/team.py``) is the lead that chooses."""

from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.ai.prompts import helper
from recruitai.ai.text import compact_json
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.errors import NotFound
from recruitai.modules.agents.flows import engine
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as repo
from recruitai.modules.agents.flows import service as flows
from recruitai.modules.agents.flows.agent_step import text_of
from recruitai.modules.agents.helpers import runner
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.agents.helpers.schemas import EXTRA_INPUT

MAX_EXPERTS = 8
LAST_CHARS = 4_000
DOES_CHARS = 200
_RECENT = 5  # runs looked at for the last finished one


@dataclass(frozen=True)
class Expert:
    key: str  # what the model calls it: never an id
    agent_id: UUID
    version: int
    name: str
    does: str
    in_flow: bool
    tools: list[str]  # what it may use, so the lead can tell who can search


@dataclass(frozen=True)
class Team:
    flow_id: (
        UUID | None
    )  # none: the person's agents, asked in the chief's chat (ADR 0090)
    name: str
    description: str
    steps: list[str]
    fields: list[tuple[str, str, bool]]  # the Start step's (name, label, required)
    experts: list[Expert]
    last: str  # the last finished run's result, "" when none
    scope: tuple[str, ...] = ()  # where the flow searches the library, if limited


@dataclass
class Answer:
    text: str
    # what its tools gave back, as (tool id, text): the sources the final check looks quotes up in
    read: list[tuple[str, str]] = field(default_factory=list)
    sources: list[tuple[str, str]] = field(default_factory=list)  # web (title, address)
    suggestions: str | None = None  # Google's search suggestions, shown with the result
    untrusted: bool = False  # a tool of it reads text strangers wrote


async def load(db: AsyncSession, *, org_id: UUID, flow_id: UUID) -> Team:
    """404 for another org's or an archived flow. The flow's own agents come first, at the version
    the flow pins (as in a run), then the person's other active ones."""
    flow, version = await flows.get_detail(db, org_id=org_id, flow_id=flow_id)
    if flow.archived_at is not None:
        raise NotFound("Flow not found.")
    graph = flows.graph_of(version)
    pinned = await engine.load_agents(db, org_id=org_id, graph=graph)
    listed = await helpers.list_agents(db, org_id=org_id)
    live, tools = {a.id: a for a, _ in listed}, {a.id: t for a, t in listed}
    # an agent nobody described is known by its instructions
    told = {i.agent_id: i.spec.instructions[:DOES_CHARS] for i in pinned.values()}
    nodes = {n.id: n for n in graph.nodes}
    ordered = [nodes[i] for i in g.topological(graph) or nodes]
    versions: dict[UUID, int] = {}
    steps: list[str] = []
    for n in ordered:
        if isinstance(n, g.ToolNode):
            steps.append(n.tool)
        elif isinstance(n, g.AgentNode) and n.agent_id in live:
            steps.append(live[n.agent_id].name)
            if (info := pinned.get(n.agent_version_id)) is not None:
                versions.setdefault(n.agent_id, info.version)
            if n.reviewer_id in live:
                boss = live[n.reviewer_id]
                versions.setdefault(boss.id, boss.current_version)
    pool = [*versions, *(i for i in live if i not in versions)][:MAX_EXPERTS]
    done = next(
        (
            r.result
            for r in await repo.list_runs(
                db, org_id=org_id, flow_id=flow_id, limit=_RECENT
            )
            if r.status == "done" and r.result
        ),
        None,
    )
    return Team(
        flow_id=flow.id,
        name=flow.name,
        description=flow.description,
        steps=steps,
        fields=[(f.name, f.label, f.required) for f in flows.start_fields(version)],
        experts=[
            Expert(
                key=f"a{i}",
                agent_id=a,
                version=versions.get(a, live[a].current_version),
                name=live[a].name,
                does=live[a].description or told.get(a, ""),
                in_flow=a in versions,
                tools=tools[a],
            )
            for i, a in enumerate(pool, 1)
        ],
        last=compact_json(done)[:LAST_CHARS] if done else "",
        scope=tuple(map(str, graph.scope)),
    )


async def mine(db: AsyncSession, *, org_id: UUID) -> Team | None:
    """The person's active agents as a team with no flow (ADR 0090); None when they have none."""
    experts = []
    for i, (agent, tools) in enumerate(
        (await helpers.list_agents(db, org_id=org_id))[:MAX_EXPERTS], 1
    ):
        does = agent.description
        if not does:  # an agent nobody described is known by its instructions
            version = await helpers.get_version(
                db, org_id=org_id, agent_id=agent.id, version=agent.current_version
            )
            does = helpers.spec_of(version).instructions[:DOES_CHARS]
        experts.append(
            Expert(
                key=f"a{i}",
                agent_id=agent.id,
                version=agent.current_version,
                name=agent.name,
                does=does,
                in_flow=False,
                tools=tools,
            )
        )
    if not experts:
        return None
    return Team(None, "", "", [], [], experts, "")


async def consult(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID | None,
    job_id: UUID | None,
    expert: Expert,
    task: str,
    given: str,
    scope: tuple[str, ...] = (),
) -> Answer:
    """One agent does one task: the runner of a flow step, its own level at the gate. This is a chat,
    so its read tools serve here even when they are off in runs (``run_tools``). ``given``: the person's own words, the only text whose addresses it may open (ADR 0069)."""
    version = await helpers.get_version(
        db, org_id=org_id, agent_id=expert.agent_id, version=expert.version
    )
    spec = helpers.spec_of(version).model_copy(update={"run_tools": True})
    context = await helpers.context_for(db, org_id=org_id, spec=spec, job_id=job_id)
    await db.commit()  # nothing held open across the model call
    tools = runner.usable(spec, get_settings(), job=job_id is not None)
    answer = Answer("", untrusted=any(t.untrusted for t in tools))
    call = helpers.tool_use(
        db,
        llm,
        org_id=org_id,
        user_id=user_id,
        job_id=job_id,
        agent_id=expert.agent_id,
        scope=scope,
    )

    async def use(tool: registry.Tool, values: dict[str, str]) -> dict[str, str]:
        out = await call(tool, values)
        answer.suggestions = out.get(registry.SUGGESTIONS) or answer.suggestions
        text = "\n".join(v for k, v in out.items() if k != registry.SUGGESTIONS)
        answer.read.append((tool.id, text[: runner.MAX_TOOL_TEXT]))
        for line in out.get(
            "sources", ""
        ).splitlines():  # "title: address", code-written
            title, _, address = line.rpartition(": ")
            if address.startswith("https://"):
                answer.sources.append((title[:300], address))
        return out

    names = [i.name for i in spec.inputs] or [EXTRA_INPUT]
    outcome = await runner.run(
        llm,
        spec,
        values=dict.fromkeys(names, task),
        context=context,
        feature=helper.feature(expert.agent_id, version.version, spec.model_tier),
        tools=tools,
        use=use,
        picks=runner.QUICK_PICKS,
        rounds=runner.QUICK_ROUNDS,
        given=given,
    )
    answer.text = text_of(outcome.result)
    return answer
