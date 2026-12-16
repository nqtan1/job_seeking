"""What a person lets agents do (ADR 0054): an agent's level, standing permissions, pausing every
agent, and the skills and lessons a session reads. The route layer checks the role and the recent
sign-in; this layer checks the values. ``permissions``, ``skills`` and ``lessons`` have row-level
security: the caller binds the org first. Logs carry ids only."""

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core import tools as registry
from recruitai.core.errors import Conflict, NotFound, ValidationFailed
from recruitai.modules.agents.authority_facts import permission_target
from recruitai.modules.agents.helpers import repository
from recruitai.modules.agents.helpers.models import Agent
from recruitai.modules.agents.helpers.schemas import PermissionIn
from recruitai.modules.agents.helpers.service import get_agent
from recruitai.modules.agents.models import Permission

logger = logging.getLogger(__name__)

PERMISSION_MAX_DAYS = 90
MAX_PERMISSIONS = 50  # live ones per org: the list is one page
SKILLS_READ = 5  # per session step: the context builder clips them again
LESSONS_READ = 10


async def set_level(
    db: AsyncSession, *, org_id: UUID, agent_id: UUID, level: int
) -> Agent:
    """Applies at once, also to a session already running: the loop reads the level each step."""
    agent = await get_agent(db, org_id=org_id, agent_id=agent_id)
    if not await repository.set_level(
        db, org_id=org_id, agent_id=agent_id, level=level
    ):
        raise Conflict("This helper is archived.")
    await db.commit()
    await db.refresh(agent)
    logger.info("agent_level_set", extra={"agent_id": str(agent_id), "level": level})
    return agent


async def paused_at(db: AsyncSession, *, org_id: UUID) -> datetime | None:
    return await repository.paused_at(db, org_id=org_id)


async def set_paused(
    db: AsyncSession, *, org_id: UUID, paused: bool
) -> datetime | None:
    """While paused, every agent's next step that would write or act is refused (reason
    ``paused``); reading goes on."""
    at = await repository.set_paused(db, org_id=org_id, paused=paused)
    await db.commit()
    logger.info("agents_paused" if paused else "agents_resumed")
    return at


async def list_permissions(db: AsyncSession, *, org_id: UUID) -> list[Permission]:
    return await repository.live_permissions(db, org_id=org_id, now=datetime.now(UTC))


def _grantable(tool_id: str) -> tuple[registry.Tool, registry.Cap]:
    """Only an outside tool with a daily limit whose target is one of its inputs: what the gate
    can match. ``telegram_send`` names ``chat`` but takes no such input, so it is refused."""
    tool = registry.all().get(tool_id)
    if (
        tool is None
        or tool.effect != "outside"
        or not tool.cap
        or tool.target not in {name for name, _ in tool.inputs}
    ):
        raise ValidationFailed("This tool cannot be given a standing permission.")
    return tool, tool.cap


def _expiry(asked: datetime | None, now: datetime) -> datetime:
    latest = now + timedelta(days=PERMISSION_MAX_DAYS)
    if asked is None:
        return latest
    if asked.tzinfo is None:
        raise ValidationFailed("The end date needs a time zone.")
    if not now < asked <= latest:
        raise ValidationFailed(
            f"A permission ends within the next {PERMISSION_MAX_DAYS} days."
        )
    return asked


async def create_permission(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, data: PermissionIn
) -> Permission:
    (tool, cap), now = _grantable(data.tool_id), datetime.now(UTC)
    if data.daily_cap > cap.user:
        raise ValidationFailed(f"This tool allows at most {cap.user} uses a day.")
    expires_at = _expiry(data.expires_at, now)
    target = permission_target(tool, data.target)
    if not target:
        raise ValidationFailed("Say who or what it may act on.")
    if data.agent_id is not None:
        await get_agent(db, org_id=org_id, agent_id=data.agent_id)  # 404 across orgs
    await repository.lock_permissions(db, org_id=org_id)  # count, then insert
    if (
        await repository.count_live_permissions(db, org_id=org_id, now=now)
        >= MAX_PERMISSIONS
    ):
        raise ValidationFailed(
            f"You can keep at most {MAX_PERMISSIONS} permissions: revoke one first."
        )
    permission = await repository.add_permission(
        db,
        org_id=org_id,
        values={
            "user_id": user_id,
            "agent_id": data.agent_id,
            "tool_id": tool.id,
            "target": target,
            "daily_cap": data.daily_cap,
            "expires_at": expires_at,
        },
    )
    await db.commit()
    logger.info(
        "permission_created",
        extra={"permission_id": str(permission.id), "tool_id": tool.id},
    )
    return permission


async def revoke_permission(
    db: AsyncSession, *, org_id: UUID, permission_id: UUID
) -> None:
    """Applies at once: the next call that would have used it asks you instead."""
    if not await repository.revoke_permission(
        db, org_id=org_id, permission_id=permission_id
    ):
        raise NotFound("Permission not found.")
    await db.commit()
    logger.info("permission_revoked", extra={"permission_id": str(permission_id)})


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
