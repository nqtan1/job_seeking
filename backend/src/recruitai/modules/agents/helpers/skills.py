"""Agent skills (ADR 0062): a person writes, edits (a new version), turns on or off and deletes
the instructions an agent follows in its sessions. The caps keep what a session reads whole:
3 active per agent + 2 for every agent = ``SKILLS_READ``, up to 6,000 characters each, 12,000 read in all = ``SKILLS_CHARS`` (migration 0066).
Skills cannot raise what an agent may do: levels and permissions are checked by code."""

import logging
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.errors import Conflict, NotFound
from recruitai.modules.agents.helpers import repository
from recruitai.modules.agents.helpers.models import Skill
from recruitai.modules.agents.helpers.schemas import SkillCreate, SkillOut, SkillPatch

logger = logging.getLogger(__name__)

SKILLS_LIMIT = 30  # per org (the list is one page)
ACTIVE_PER_AGENT = 3
ACTIVE_FOR_ALL = 2


def out(skill: Skill, instructions: str) -> SkillOut:
    return SkillOut(
        id=skill.id,
        agent_id=skill.agent_id,
        name=skill.name,
        instructions=instructions,
        version=skill.current_version,
        enabled=skill.enabled,
        created_at=skill.created_at,
    )


async def _get(db: AsyncSession, org_id: UUID, skill_id: UUID) -> tuple[Skill, str]:
    row = await repository.get_skill(db, org_id=org_id, skill_id=skill_id)
    if row is None:
        raise NotFound("Skill not found.")
    return row


async def _check_active_room(
    db: AsyncSession, org_id: UUID, agent_id: UUID | None
) -> None:
    cap = ACTIVE_PER_AGENT if agent_id else ACTIVE_FOR_ALL
    if (
        await repository.count_skills(db, org_id=org_id, active_for=agent_id or True)
        >= cap
    ):
        raise Conflict(
            f"At most {cap} skills can be on at once here. Turn one off first.",
            code="skills_active_limit",
        )


async def _check_name(
    db: AsyncSession,
    org_id: UUID,
    agent_id: UUID | None,
    name: str,
    except_id: UUID | None = None,
) -> None:
    if await repository.skill_name_taken(
        db, org_id=org_id, agent_id=agent_id, name=name, except_id=except_id
    ):
        raise Conflict(
            "A skill with this name already exists here.", code="skill_name_taken"
        )


async def list_all(db: AsyncSession, *, org_id: UUID) -> list[SkillOut]:
    rows = await repository.list_skills(db, org_id=org_id, limit=SKILLS_LIMIT)
    return [out(skill, text) for skill, text in rows]


async def create(db: AsyncSession, *, org_id: UUID, body: SkillCreate) -> SkillOut:
    if body.agent_id is not None:
        agent = await repository.get_agent(db, org_id=org_id, agent_id=body.agent_id)
        if agent is None or agent.archived_at is not None:
            raise NotFound("Helper not found.")
    await repository.lock_skills(db, org_id=org_id)
    if await repository.count_skills(db, org_id=org_id) >= SKILLS_LIMIT:
        raise Conflict(
            f"You can keep up to {SKILLS_LIMIT} skills. Delete one first.",
            code="skills_limit",
        )
    await _check_name(db, org_id, body.agent_id, body.name)
    if body.enabled:
        await _check_active_room(db, org_id, body.agent_id)
    skill = await repository.insert_skill(
        db,
        org_id=org_id,
        agent_id=body.agent_id,
        name=body.name,
        instructions=body.instructions,
        enabled=body.enabled,
    )
    result = out(skill, body.instructions)
    await db.commit()
    logger.info(
        "skill_created",
        extra={"skill_id": str(result.id), "agent_id": str(body.agent_id)},
    )
    return result


async def patch(
    db: AsyncSession, *, org_id: UUID, skill_id: UUID, body: SkillPatch
) -> SkillOut:
    await repository.lock_skills(db, org_id=org_id)
    skill, current = await _get(db, org_id, skill_id)
    values: dict[str, object] = {}
    if body.name is not None and body.name != skill.name:
        await _check_name(db, org_id, skill.agent_id, body.name, except_id=skill.id)
        values["name"] = body.name
    if body.enabled is not None and body.enabled != skill.enabled:
        if body.enabled:
            await _check_active_room(db, org_id, skill.agent_id)
        values["enabled"] = body.enabled
    text = body.instructions if body.instructions not in (None, current) else None
    if text is not None and body.based_on != skill.current_version:
        raise Conflict(
            "This skill changed since you opened it. Reload it and edit again.",
            code="skill_stale",
        )
    if values or text is not None:
        await repository.update_skill(
            db, org_id=org_id, skill_id=skill.id, values=values, instructions=text
        )
    await db.commit()
    skill, current = await _get(db, org_id, skill_id)
    logger.info(
        "skill_updated",
        extra={"skill_id": str(skill.id), "version": skill.current_version},
    )
    return out(skill, current)


async def delete(db: AsyncSession, *, org_id: UUID, skill_id: UUID) -> None:
    if not await repository.delete_skill(db, org_id=org_id, skill_id=skill_id):
        raise NotFound("Skill not found.")
    await db.commit()
    logger.info("skill_deleted", extra={"skill_id": str(skill_id)})
