"""All SQL for helpers (agents and their versions). Every query filters by org_id."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Select, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import rows_affected
from recruitai.modules.agents.helpers.models import (
    Agent,
    AgentVersion,
    Lesson,
    Skill,
    SkillVersion,
)
from recruitai.modules.agents.models import AuthorityEvent, Permission
from recruitai.modules.identity.models import Organization


async def count_agents(
    session: AsyncSession, *, org_id: UUID, include_archived: bool = False
) -> int:
    stmt = select(func.count()).select_from(Agent).where(Agent.org_id == org_id)
    if not include_archived:
        stmt = stmt.where(Agent.archived_at.is_(None))
    return (await session.execute(stmt)).scalar_one()


async def create_agent(
    session: AsyncSession, *, org_id: UUID, values: dict[str, Any]
) -> Agent:
    agent = Agent(org_id=org_id, **values)
    session.add(agent)
    await session.flush()
    await session.refresh(agent)
    return agent


async def get_agent(
    session: AsyncSession, *, org_id: UUID, agent_id: UUID
) -> Agent | None:
    return (
        await session.execute(
            select(Agent).where(Agent.id == agent_id, Agent.org_id == org_id)
        )
    ).scalar_one_or_none()


async def list_agents(
    session: AsyncSession, *, org_id: UUID
) -> list[tuple[Agent, list[str]]]:
    """Each live helper with its current version's chat tools, in one query."""
    rows = await session.execute(
        select(Agent, AgentVersion.tools)
        .join(
            AgentVersion,
            (AgentVersion.agent_id == Agent.id)
            & (AgentVersion.version == Agent.current_version)
            & (AgentVersion.org_id == org_id),
        )
        .where(Agent.org_id == org_id, Agent.archived_at.is_(None))
        .order_by(Agent.updated_at.desc(), Agent.id)
    )
    return [(a, tools) for a, tools in rows]


async def add_version(
    session: AsyncSession, *, org_id: UUID, agent_id: UUID, values: dict[str, Any]
) -> AgentVersion:
    version = AgentVersion(org_id=org_id, agent_id=agent_id, **values)
    session.add(version)
    await session.flush()
    await session.refresh(version)
    return version


async def get_version(
    session: AsyncSession, *, org_id: UUID, agent_id: UUID, version: int
) -> AgentVersion | None:
    return (
        await session.execute(
            select(AgentVersion).where(
                AgentVersion.org_id == org_id,
                AgentVersion.agent_id == agent_id,
                AgentVersion.version == version,
            )
        )
    ).scalar_one_or_none()


async def list_versions(
    session: AsyncSession, *, org_id: UUID, agent_id: UUID
) -> list[AgentVersion]:
    return list(
        (
            await session.execute(
                select(AgentVersion)
                .where(AgentVersion.org_id == org_id, AgentVersion.agent_id == agent_id)
                .order_by(AgentVersion.version.desc())
            )
        ).scalars()
    )


async def all_for_org(
    session: AsyncSession, *, org_id: UUID
) -> tuple[list[Agent], list[AgentVersion]]:
    agents = (
        await session.execute(select(Agent).where(Agent.org_id == org_id))
    ).scalars()
    versions = (
        await session.execute(select(AgentVersion).where(AgentVersion.org_id == org_id))
    ).scalars()
    return list(agents), list(versions)


async def versions_by_ids(
    session: AsyncSession, *, org_id: UUID, version_ids: list[UUID]
) -> list[tuple[AgentVersion, Agent]]:
    """Pinned helper versions of this org with their agent. An archived helper still runs the
    flows that pin it (a version is immutable); a missing or foreign one is absent."""
    if not version_ids:
        return []
    rows = await session.execute(
        select(AgentVersion, Agent)
        .join(Agent, Agent.id == AgentVersion.agent_id)
        .where(
            AgentVersion.org_id == org_id,
            Agent.org_id == org_id,
            AgentVersion.id.in_(version_ids),
        )
    )
    return [(v, a) for v, a in rows.all()]


async def permissions_for_org(
    session: AsyncSession, *, org_id: UUID
) -> list[Permission]:
    rows = await session.execute(select(Permission).where(Permission.org_id == org_id))
    return list(rows.scalars())


async def events_for_org(
    session: AsyncSession, *, org_id: UUID
) -> list[AuthorityEvent]:
    rows = await session.execute(
        select(AuthorityEvent).where(AuthorityEvent.org_id == org_id)
    )
    return list(rows.scalars())


async def delete_events_older_than(session: AsyncSession, *, cutoff: datetime) -> int:
    """Retention sweep over every org: the trace of old decisions goes."""
    gone = await session.execute(
        delete(AuthorityEvent).where(AuthorityEvent.at < cutoff)
    )
    return int(getattr(gone, "rowcount", 0) or 0)


async def set_level(
    session: AsyncSession, *, org_id: UUID, agent_id: UUID, level: int
) -> bool:
    result = await session.execute(
        update(Agent)
        .where(
            Agent.id == agent_id, Agent.org_id == org_id, Agent.archived_at.is_(None)
        )
        .values(level=level, updated_at=func.now())
    )
    return rows_affected(result) == 1


async def paused_at(session: AsyncSession, *, org_id: UUID) -> datetime | None:
    return await session.scalar(
        select(Organization.agents_paused_at).where(Organization.id == org_id)
    )


async def set_paused(
    session: AsyncSession, *, org_id: UUID, paused: bool
) -> datetime | None:
    """Pausing keeps the first pause time; resuming clears it."""
    value = func.coalesce(Organization.agents_paused_at, func.now()) if paused else None
    return await session.scalar(
        update(Organization)
        .where(Organization.id == org_id)
        .values(agents_paused_at=value)
        .returning(Organization.agents_paused_at)
    )


def _live(org_id: UUID, now: datetime) -> list[Any]:
    return [
        Permission.org_id == org_id,
        Permission.revoked_at.is_(None),
        or_(Permission.expires_at.is_(None), Permission.expires_at > now),
    ]


async def live_permissions(
    session: AsyncSession, *, org_id: UUID, now: datetime
) -> list[Permission]:
    rows = await session.execute(
        select(Permission)
        .where(*_live(org_id, now))
        .order_by(Permission.created_at.desc(), Permission.id)
    )
    return list(rows.scalars())


async def lock_permissions(session: AsyncSession, *, org_id: UUID) -> None:
    """Held until commit: two creations cannot both pass the per-org limit."""
    await session.execute(
        select(
            func.pg_advisory_xact_lock(
                func.hashtextextended(f"permissions:{org_id}", 0)
            )
        )
    )


async def count_live_permissions(
    session: AsyncSession, *, org_id: UUID, now: datetime
) -> int:
    return (
        await session.execute(
            select(func.count(Permission.id)).where(*_live(org_id, now))
        )
    ).scalar_one()


async def add_permission(
    session: AsyncSession, *, org_id: UUID, values: dict[str, Any]
) -> Permission:
    permission = Permission(org_id=org_id, **values)
    session.add(permission)
    await session.flush()
    await session.refresh(permission)
    return permission


async def revoke_permission(
    session: AsyncSession, *, org_id: UUID, permission_id: UUID
) -> bool:
    """Revoking twice is fine: the first time is kept."""
    result = await session.execute(
        update(Permission)
        .where(Permission.id == permission_id, Permission.org_id == org_id)
        .values(revoked_at=func.coalesce(Permission.revoked_at, func.now()))
    )
    return rows_affected(result) == 1


async def current_skills(
    session: AsyncSession, *, org_id: UUID, agent_id: UUID | None, limit: int
) -> list[tuple[str, str]]:
    """(name, instructions) of the current version of each skill for this agent or for every
    agent; with no agent, the ones for every agent."""
    rows = await session.execute(
        select(Skill.name, SkillVersion.instructions)
        .join(
            SkillVersion,
            (SkillVersion.skill_id == Skill.id)
            & (SkillVersion.version == Skill.current_version)
            & (SkillVersion.org_id == org_id),
        )
        .where(
            Skill.org_id == org_id,
            Skill.enabled.is_(True),
            or_(Skill.agent_id.is_(None), Skill.agent_id == agent_id),
        )
        .order_by(Skill.name, Skill.id)
        .limit(limit)
    )
    return [(name, text) for name, text in rows.all()]


async def lock_skills(session: AsyncSession, *, org_id: UUID) -> None:
    """Per-org lock, released at commit: two writes cannot both take the last slot or a name."""
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(f"skills:{org_id}", 0)))
    )


def _with_text() -> Select[Skill, str]:
    return select(Skill, SkillVersion.instructions).join(
        SkillVersion,
        (SkillVersion.skill_id == Skill.id)
        & (SkillVersion.version == Skill.current_version),
    )


async def list_skills(
    session: AsyncSession, *, org_id: UUID, limit: int
) -> list[tuple[Skill, str]]:
    rows = await session.execute(
        _with_text()
        .where(Skill.org_id == org_id, SkillVersion.org_id == org_id)
        .order_by(func.lower(Skill.name), Skill.id)
        .limit(limit)
    )
    return [(skill, text) for skill, text in rows.all()]


async def get_skill(
    session: AsyncSession, *, org_id: UUID, skill_id: UUID
) -> tuple[Skill, str] | None:
    row = (
        await session.execute(
            _with_text().where(
                Skill.id == skill_id,
                Skill.org_id == org_id,
                SkillVersion.org_id == org_id,
            )
        )
    ).first()
    return None if row is None else (row[0], row[1])


async def count_skills(
    session: AsyncSession, *, org_id: UUID, active_for: UUID | None | bool = False
) -> int:
    """Skills of the org; with ``active_for`` (an agent id, or None for every agent) only the
    enabled ones of that scope."""
    stmt = select(func.count()).select_from(Skill).where(Skill.org_id == org_id)
    if active_for is not False:
        agent = None if active_for is True else active_for
        stmt = stmt.where(
            Skill.enabled.is_(True), Skill.agent_id.is_not_distinct_from(agent)
        )
    return (await session.execute(stmt)).scalar_one()


async def skill_name_taken(
    session: AsyncSession,
    *,
    org_id: UUID,
    agent_id: UUID | None,
    name: str,
    except_id: UUID | None = None,
) -> bool:
    stmt = (
        select(func.count())
        .select_from(Skill)
        .where(
            Skill.org_id == org_id,
            Skill.agent_id.is_not_distinct_from(agent_id),
            func.lower(Skill.name) == name.lower(),
        )
    )
    if except_id is not None:
        stmt = stmt.where(Skill.id != except_id)
    return (await session.execute(stmt)).scalar_one() > 0


async def insert_skill(
    session: AsyncSession,
    *,
    org_id: UUID,
    agent_id: UUID | None,
    name: str,
    instructions: str,
    enabled: bool,
) -> Skill:
    skill = Skill(
        org_id=org_id, agent_id=agent_id, name=name, current_version=1, enabled=enabled
    )
    session.add(skill)
    await session.flush()
    session.add(
        SkillVersion(
            org_id=org_id, skill_id=skill.id, version=1, instructions=instructions
        )
    )
    await session.flush()
    await session.refresh(skill)
    return skill


async def update_skill(
    session: AsyncSession,
    *,
    org_id: UUID,
    skill_id: UUID,
    values: dict[str, Any],
    instructions: str | None = None,
) -> None:
    """``instructions`` adds the next version (current_version + 1) and points the skill at it."""
    if instructions is not None:
        version = (
            await session.execute(
                select(Skill.current_version).where(
                    Skill.id == skill_id, Skill.org_id == org_id
                )
            )
        ).scalar_one() + 1
        session.add(
            SkillVersion(
                org_id=org_id,
                skill_id=skill_id,
                version=version,
                instructions=instructions,
            )
        )
        values = {**values, "current_version": version}
    await session.execute(
        update(Skill)
        .where(Skill.id == skill_id, Skill.org_id == org_id)
        .values(**values)
    )


async def delete_skill(session: AsyncSession, *, org_id: UUID, skill_id: UUID) -> bool:
    """Its versions go with it (cascade)."""
    result = await session.execute(
        delete(Skill).where(Skill.id == skill_id, Skill.org_id == org_id)
    )
    return rows_affected(result) == 1


async def recent_lessons(
    session: AsyncSession,
    *,
    org_id: UUID,
    agent_id: UUID | None,
    work_id: UUID | None,
    limit: int,
) -> list[str]:
    """The newest lessons about this agent or this work, newest first."""
    scope = [Lesson.agent_id == agent_id] if agent_id else []
    scope += [Lesson.work_id == work_id] if work_id else []
    if not scope:
        return []
    rows = await session.execute(
        select(Lesson.text)
        .where(Lesson.org_id == org_id, or_(*scope))
        .order_by(Lesson.created_at.desc(), Lesson.id)
        .limit(limit)
    )
    return list(rows.scalars())


async def skill_rows_for_org(
    session: AsyncSession, *, org_id: UUID
) -> dict[str, list[Any]]:
    return {
        model.__tablename__: list(
            (
                await session.execute(select(model).where(model.org_id == org_id))
            ).scalars()
        )
        for model in (Skill, SkillVersion, Lesson)
    }
