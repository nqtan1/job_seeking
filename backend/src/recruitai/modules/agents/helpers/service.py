"""Helpers: identity, immutable versions, trial runs (ADR 0031). Services never import FastAPI."""

from datetime import datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.ai.prompts import helper
from recruitai.ai.text import compact_json
from recruitai.config import get_settings
from recruitai.core import tool_calls
from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Level, tool_level
from recruitai.core.errors import Conflict, NotFound, ValidationFailed
from recruitai.core.export import rows_as_dicts
from recruitai.core.ids import new_id
from recruitai.core.step_events import OnEvent
from recruitai.modules.agents import versioning
from recruitai.modules.agents.helpers import repository, runner
from recruitai.modules.agents.helpers.models import Agent, AgentVersion
from recruitai.modules.agents.helpers.schemas import (
    DEFAULT_TOOLS,
    AgentCreate,
    AgentPatch,
    Avatar,
    OutputField,
    OutputSpec,
    VersionCreate,
    VersionSpec,
    agent_tool,
)

MAX_AGENTS_PER_ORG = 20
MAX_AGENTS_EVER = 100  # archived ones count too: archiving is not a way around the cap
SKILLS_READ = 5  # per session step: the context builder clips them again
LESSONS_READ = 10
PROFILE_CHARS, JOB_CHARS, FIT_CHARS = 6_000, 10_000, 4_000
_IDENTITY_KEYS = ("personal_info", "references")
# the coach's chat tools: a helper's reads by default, plus the writes it proposes (ADR 0042)
COACH_TOOLS = [
    *DEFAULT_TOOLS,
    "remember",
    "add_to_tracker",
    "save_note",
    "letter_draft",
    "fit_check",
    "find_offers",
    "set_up_job_hunter",
    "run_routine",
]
# the Assistant's too, in a chat with no job in focus (ADR 0076)
CALENDAR_TOOLS = [
    "calendar_events",
    "calendar_create_event",
    "calendar_update_event",
    "calendar_delete_event",
]


def default_avatar(agent_id: UUID) -> Avatar:
    """Unique and stable per agent: parts picked from the random tail of its UUID."""
    b = agent_id.bytes
    return Avatar(
        seed=agent_id,
        body=b[10] % 8,
        palette=b[11] % 12,
        eyes=b[12] % 6,
        accessory=b[13] % 8,
    )


def spec_of(version: AgentVersion) -> VersionSpec:
    return VersionSpec.model_validate(
        {
            "role": version.role,
            "instructions": version.instructions,
            "model_tier": version.model_tier,
            "inputs": version.inputs,
            "context_sources": version.context_sources,
            "output": version.output_spec,
            # a tool no longer offered in chat is dropped, so an old version still reads
            "tools": [t for t in version.tools if agent_tool(t)],
            "run_tools": version.run_tools,
        }
    )


def _values(spec: VersionSpec, note: str, version: int) -> dict[str, Any]:
    dumped = spec.model_dump(mode="json")
    return {
        "version": version,
        "role": dumped["role"],
        "instructions": dumped["instructions"],
        "model_tier": dumped["model_tier"],
        "inputs": dumped["inputs"],
        "context_sources": dumped["context_sources"],
        "output_spec": dumped["output"],
        "tools": dumped["tools"],
        "run_tools": dumped["run_tools"],
        "note": note,
    }


async def create_agent(
    db: AsyncSession, *, org_id: UUID, data: AgentCreate
) -> tuple[Agent, AgentVersion]:
    if await repository.count_agents(db, org_id=org_id) >= MAX_AGENTS_PER_ORG:
        raise ValidationFailed(f"You can have at most {MAX_AGENTS_PER_ORG} helpers.")
    if (
        await repository.count_agents(db, org_id=org_id, include_archived=True)
        >= MAX_AGENTS_EVER
    ):
        raise ValidationFailed("You have reached the limit of helpers you can create.")
    agent_id = new_id()
    agent = await repository.create_agent(
        db,
        org_id=org_id,
        values={
            "id": agent_id,
            "name": data.name.strip(),
            "description": data.description.strip(),
            "avatar": (data.avatar or default_avatar(agent_id)).model_dump(mode="json"),
            "current_version": 1,
        },
    )
    version = await repository.add_version(
        db, org_id=org_id, agent_id=agent.id, values=_values(data.spec, data.note, 1)
    )
    await db.commit()
    return agent, version


async def get_agent(db: AsyncSession, *, org_id: UUID, agent_id: UUID) -> Agent:
    agent = await repository.get_agent(db, org_id=org_id, agent_id=agent_id)
    if agent is None:
        raise NotFound("Helper not found.")
    return agent


async def get_detail(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID
) -> tuple[Agent, AgentVersion]:
    agent = await get_agent(db, org_id=org_id, agent_id=agent_id)
    return agent, await get_version(
        db, org_id=org_id, agent_id=agent_id, version=agent.current_version
    )


async def get_version(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID, version: int
) -> AgentVersion:
    row = await repository.get_version(
        db, org_id=org_id, agent_id=agent_id, version=version
    )
    if row is None:
        raise NotFound("Version not found.")
    return row


async def list_agents(
    db: AsyncSession, *, org_id: UUID
) -> list[tuple[Agent, list[str]]]:
    """Each helper with its current chat tools (one no longer offered in chat is dropped)."""
    rows = await repository.list_agents(db, org_id=org_id)
    return [(a, [t for t in tools if agent_tool(t)]) for a, tools in rows]


async def list_versions(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID
) -> list[AgentVersion]:
    await get_agent(db, org_id=org_id, agent_id=agent_id)
    return await repository.list_versions(db, org_id=org_id, agent_id=agent_id)


async def _check_reviewer(
    db: AsyncSession, org_id: UUID, agent: Agent, reviewer_id: UUID | None
) -> None:
    """A reviewer is another active agent of the org that is not below this one, and the chain
    never loops back (404 across orgs, 422 otherwise)."""
    if reviewer_id is None:
        return
    reviewer = await get_agent(db, org_id=org_id, agent_id=reviewer_id)
    if (
        reviewer.id == agent.id
        or reviewer.archived_at is not None
        or reviewer.level < agent.level
    ):
        raise ValidationFailed(
            "A reviewer must be another active agent of the same level or higher."
        )
    up, seen = reviewer, {agent.id}
    while up.reviewer_id is not None and up.id not in seen:
        seen.add(up.id)
        if up.reviewer_id == agent.id:
            raise ValidationFailed("The reviewers would review each other.")
        up = await get_agent(db, org_id=org_id, agent_id=up.reviewer_id)


# What no reviewer agent may approve: it reaches other people, or it cannot be undone.
PERSON_ONLY = frozenset({"send_email", "calendar_delete_event"})


async def reviewer_of(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID | None, tool: registry.Tool
) -> Agent | None:
    """The agent that may decide this agent's waiting step on ``tool``, or None (the person
    decides): it must exist and be active, be allowed to act at the tool's level itself, and the
    tool must not be one only the person may approve."""
    if agent_id is None or tool.id in PERSON_ONLY:
        return None
    agent = await get_agent(db, org_id=org_id, agent_id=agent_id)
    if agent.reviewer_id is None:
        return None
    boss = await get_agent(db, org_id=org_id, agent_id=agent.reviewer_id)
    if boss.archived_at is not None or boss.level < tool_level(tool):
        return None
    return boss


async def patch_agent(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID, data: AgentPatch
) -> Agent:
    agent = await get_agent(db, org_id=org_id, agent_id=agent_id)
    if agent.archived_at is not None:
        raise Conflict("This helper is archived.")
    values: dict[str, Any] = {}
    if data.name is not None:
        values["name"] = data.name.strip()
    if data.description is not None:
        values["description"] = data.description.strip()
    if data.avatar is not None:
        values["avatar"] = data.avatar.model_dump(mode="json")
    if "reviewer_id" in data.model_fields_set:
        await _check_reviewer(db, org_id, agent, data.reviewer_id)
        values["reviewer_id"] = data.reviewer_id
    if values:
        await versioning.update_row(
            db, Agent, org_id=org_id, id=agent_id, values=values
        )
        await db.commit()
        await db.refresh(agent)
    return agent


async def add_version(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID, data: VersionCreate
) -> AgentVersion:
    agent = await get_agent(db, org_id=org_id, agent_id=agent_id)
    number = await versioning.claim_next_version(
        db, Agent, agent, org_id=org_id, based_on=data.based_on, noun="agent"
    )
    version = await repository.add_version(
        db,
        org_id=org_id,
        agent_id=agent_id,
        values=_values(data.spec, data.note, number),
    )
    await db.commit()
    return version


async def archive(db: AsyncSession, *, org_id: UUID, agent_id: UUID) -> None:
    await get_agent(db, org_id=org_id, agent_id=agent_id)
    await versioning.archive_row(db, Agent, org_id=org_id, id=agent_id)
    await db.commit()


async def context_for(
    db: AsyncSession,
    *,
    org_id: UUID,
    spec: VersionSpec,
    job_id: UUID | None,
    llm: LLMGateway | None = None,
) -> dict[str, str]:
    """The attached sources as text. Contact details and references never go in (ADR 0031).
    With ``llm`` (a test run), a job that has no fit analysis yet gets one first, so a helper that
    reads it can be tried at once; in a flow a "Check my fit" step provides it instead."""
    out: dict[str, str] = {}
    needs_job = "job" in spec.context_sources or "fit" in spec.context_sources
    if needs_job and job_id is None:
        raise ValidationFailed("This helper needs a job: pick one.")
    call = registry.Call(db, llm, org_id, None, job_id, {})
    if "profile" in spec.context_sources:
        profile = await registry.read("profile", call) or {}
        data = {k: v for k, v in profile.items() if k not in _IDENTITY_KEYS}
        out["profile"] = compact_json(data)[:PROFILE_CHARS]
    if needs_job and job_id is not None:
        job = await registry.read("job", call)  # 404 across orgs
        if "job" in spec.context_sources:
            out["job"] = compact_json(job)[:JOB_CHARS]
        if "fit" in spec.context_sources:
            fit = await registry.read("fit", call)
            if fit is None:
                raise ValidationFailed(
                    "This helper needs a fit analysis: add a “Check my fit” step before it."
                )
            out["fit"] = compact_json(fit)[:FIT_CHARS]
    # ADR 0042: plain text the owner can see and edit in Settings
    for source in ("memory", "situation"):
        got = (
            await registry.read(source, call)
            if source in spec.context_sources
            else None
        )
        if got:
            out[source] = got["text"]
    return out


def tool_use(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID | None,
    job_id: UUID | None,
    agent_id: UUID | None = None,
    scope: tuple[str, ...] = (),
) -> runner.Use:
    """Binds a run's tool calls to its tenant, job and helper (its ``level`` is the authority of
    every call, ADR 0054; a call with no helper counts as level 3); each call ends its transaction (reads only,
    see ``runner.usable``), so nothing is held open across the next model call. A commit, not a
    rollback: a rollback would expire the flow engine's loaded run and step."""

    async def use(tool: registry.Tool, values: dict[str, str]) -> dict[str, str]:
        call = registry.Call(db, llm, org_id, user_id, job_id, values, scope=scope)
        level = 3
        if agent_id is not None:
            level = (await get_agent(db, org_id=org_id, agent_id=agent_id)).level
        actor = Actor(org_id, user_id, "owner", "agent", agent_id, cast(Level, level))
        try:
            return await tool_calls.invoke(tool, call, actor=actor)
        finally:
            await db.commit()

    return use


async def try_it(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    agent_id: UUID,
    spec: VersionSpec,
    inputs: dict[str, str],
    job_id: UUID | None,
    on_event: OnEvent = None,
) -> runner.Outcome:
    """Runs a draft spec once. Quota and ``ai_calls`` are handled by the tenant-bound gateway;
    nothing is stored."""
    agent = await get_agent(db, org_id=org_id, agent_id=agent_id)
    if agent.archived_at is not None:
        raise Conflict("This helper is archived.")
    runner.check_inputs(spec, inputs)  # before any context load or model call
    context = await context_for(db, org_id=org_id, spec=spec, job_id=job_id, llm=llm)
    await db.rollback()  # no transaction held open across the model call
    return await runner.run(
        llm,
        spec,
        values=inputs,
        context=context,
        feature=helper.feature(
            agent_id, "draft"
        ),  # not `agent`: expired by the rollback
        tools=runner.usable(spec, get_settings(), job=job_id is not None),
        use=tool_use(
            db, llm, org_id=org_id, user_id=user_id, job_id=job_id, agent_id=agent_id
        ),
        on_event=on_event,
        picks=runner.QUICK_PICKS,
        rounds=runner.QUICK_ROUNDS,
    )


DEMO_FEATURE = helper.feature("demo", "redflags")
_DEMO_INSTRUCTIONS = (
    "Read the job and list warning signs a job seeker should know about: vague duties, "
    "unrealistic requirements, pay or contract concerns, pressure wording. Then give a risk "
    "level. Use what the job text says, and a web search about the employer if it helps. "
    "Always answer in the language of the job text."
)


async def run_demo(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    text: str,
    on_event: OnEvent = None,
) -> dict[str, Any]:
    """The public free try (ADR 0047): the ready-made "Job red-flag checker" (web starter
    ``redflags``) on pasted text, which the runner fences like any untrusted data. At most one web
    search, run in-process on ``llm`` (never on the tools service: it would spend another quota),
    and only if the backend can ground. Nothing is stored."""
    spec = VersionSpec(
        instructions=_DEMO_INSTRUCTIONS,
        tools=["web_search"],
        run_tools=True,
        output=OutputSpec(
            kind="fields",
            fields=[
                OutputField(
                    name="risk", type="choice", options=["low", "medium", "high"]
                ),
                OutputField(name="signs", type="list"),
            ],
        ),
    )
    search = registry.get("web_search")
    grounded = llm.capabilities(
        "flow_web_search"
    ).web_grounding  # what its handler asks

    async def use(tool: registry.Tool, values: dict[str, str]) -> dict[str, str]:
        call = registry.Call(db, llm, org_id, user_id, None, values)
        actor = Actor(org_id, user_id, "owner", "agent")
        return await tool_calls.invoke(tool, call, actor=actor, local=True)

    outcome = await runner.run(
        llm,
        spec,
        values={},
        context={"job": text},
        feature=DEMO_FEATURE,
        tools=[search] if grounded else [],
        use=use,
        on_event=on_event,
        picks=1,
    )
    return outcome.result


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, object]]]:
    agents, versions = await repository.all_for_org(db, org_id=org_id)
    skills = await repository.skill_rows_for_org(db, org_id=org_id)
    return {
        **{name: rows_as_dicts(rows) for name, rows in skills.items()},
        "agents": rows_as_dicts(agents),
        "agent_versions": rows_as_dicts(versions),
        "permissions": rows_as_dicts(
            await repository.permissions_for_org(db, org_id=org_id)
        ),
        "authority_events": rows_as_dicts(
            await repository.events_for_org(db, org_id=org_id)
        ),
    }


async def sweep_authority_events(db: AsyncSession, *, cutoff: datetime) -> int:
    """Retention (90 days, ADR 0054): the audit trail of the authority gate."""
    deleted = await repository.delete_events_older_than(db, cutoff=cutoff)
    await db.commit()
    return deleted


async def guidance(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID | None, work_id: UUID | None
) -> tuple[list[tuple[str, str]], list[str]]:
    """What a session step reads besides its work: the current version of the skills of this
    agent (and of every agent), and the newest lessons about the agent or the work."""
    skills = await repository.current_skills(
        db, org_id=org_id, agent_id=agent_id, limit=SKILLS_READ
    )
    lessons = await repository.recent_lessons(
        db, org_id=org_id, agent_id=agent_id, work_id=work_id, limit=LESSONS_READ
    )
    return skills, lessons
