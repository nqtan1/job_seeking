"""What ``core.authority.decide`` needs to know about one call, read from the database, and the
audit row written after it (ADR 0054). Registered with ``core.tool_calls`` at import time.
Every query filters ``org_id``. Ids and codes only are stored, never arguments or recipients."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import get_settings
from recruitai.core import tool_calls
from recruitai.core.authority import Actor, Decision, Denied, Facts
from recruitai.core.tools import Call, Tool
from recruitai.modules.agents.connections import google
from recruitai.modules.agents.contacts.service import normalize as email_address
from recruitai.modules.agents.flows.repository.effects import claim_effect
from recruitai.modules.agents.models import AuthorityEvent, Permission
from recruitai.modules.identity.models import Organization


def _today() -> datetime:
    return datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


def _enabled(tool: Tool) -> bool:
    # ponytail: the pack flag only. A tool whose ``needs`` settings are unset still fails in its
    # handler with its own code (the Tools page already says "not configured"); denying it here
    # with ``not_configured`` arrives with the settings specs (B3)
    return tool.flag is None or bool(getattr(get_settings(), tool.flag))


def permission_target(tool: Tool, raw: str) -> str:
    """A permission's target written as the tool's handler reads it (``send_email`` lowers and
    checks the address the same way), so the gate's match is exact. Raises ``ValidationFailed``."""
    return email_address(raw) if tool.id == "send_email" else raw.strip()


async def _lock(db: AsyncSession, key: str) -> None:
    """A transaction-long advisory lock (the same keys ``claim_effect`` takes). Taken here, outside
    any savepoint, it stays held until the caller's commit: Postgres releases a lock taken inside
    a savepoint when that savepoint is rolled back, so the check below must not rely on one."""
    await db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(key, 0))))


async def _permission(actor: Actor, tool: Tool, call: Call) -> UUID | None:
    """A live standing permission of this org for (tool, target, agent) with room left today.
    Only a level-4 agent can use one. The count and the allow row that follows are one step: a
    lock on the permission is held until the caller commits, so two calls cannot both take the
    last use."""
    if tool.effect != "outside" or actor.agent_level != 4:
        return None
    db, now = call.db, datetime.now(UTC)
    target = call.get(tool.target).strip().lower() if tool.target else ""
    query = (
        select(Permission.id, Permission.daily_cap)
        .where(
            Permission.org_id == actor.org_id,
            Permission.tool_id == tool.id,
            Permission.revoked_at.is_(None),
            (Permission.expires_at.is_(None)) | (Permission.expires_at > now),
            (Permission.target.is_(None)) | (func.lower(Permission.target) == target),
            (Permission.agent_id.is_(None)) | (Permission.agent_id == actor.agent_id),
        )
        .order_by(
            Permission.target.is_(None), Permission.agent_id.is_(None)
        )  # narrowest first
    )
    for permission_id, daily_cap in (await db.execute(query)).all():
        await _lock(db, f"permission:{permission_id}")
        used = await db.scalar(
            select(func.count(AuthorityEvent.id)).where(
                AuthorityEvent.org_id == actor.org_id,
                AuthorityEvent.permission_id == permission_id,
                AuthorityEvent.outcome == "allow",
                AuthorityEvent.at >= _today(),
            )
        )
        if (used or 0) < daily_cap:
            return permission_id
    return None


def _gate_claims(actor: Actor, call: Call) -> bool:
    """The callers that leave the ledger to the gate: a session's own step, an agent's own call in
    a run (the pages it opens, ADR 0069), and the step the person approved in a session
    (``work.review.approve``). A flow's tool steps, confirmed chat cards and the
    Tools page claim their own, with their own run and node."""
    in_session = getattr(call, "session_id", None) is not None
    return actor.via in ("session", "agent") or (actor.via == "confirm" and in_session)


async def _connected(actor: Actor, tool: Tool, call: Call) -> bool:
    """A tool that needs Google's settings acts on the person's Google connection: it must be
    active (calendar scope granted, token not refused). Other tools: their handlers check."""
    if not set(google.NEEDS) <= set(tool.needs):
        return True
    if actor.user_id is None:
        return False
    found = await google.calendar_id(
        call.db, org_id=actor.org_id, user_id=actor.user_id
    )
    return found is not None


async def _cap_left(actor: Actor, tool: Tool, call: Call) -> bool:
    """Would a claim succeed? Asked by claiming inside a savepoint that is rolled back, only for
    the callers that leave the ledger to the gate (``_gate_claims``). The ledger's locks are taken
    first, outside the savepoint, so they are still held when the real claim follows."""
    if tool.cap is None or not _gate_claims(actor, call):
        return True
    if actor.user_id is None:
        return False
    await _lock(call.db, f"effects:{actor.user_id}")
    if tool.cap.everyone is not None:
        await _lock(call.db, f"effects:all:{tool.id}")
    async with call.db.begin_nested() as savepoint:
        verdict = await _claim_row(actor, tool, call.db, actor.user_id)
        await savepoint.rollback()
    return verdict != "capped"


async def _claim_row(actor: Actor, tool: Tool, db: AsyncSession, user_id: UUID) -> str:
    assert tool.cap is not None
    return await claim_effect(
        db,
        org_id=actor.org_id,
        user_id=user_id,
        run_id=None,
        node_id=uuid4(),
        kind=tool.id,
        daily_cap=tool.cap.user,
        global_cap=tool.cap.everyone,
        once=tool.cap.once,
    )


async def facts(actor: Actor, tool: Tool, call: Call) -> Facts:
    paused_at = await call.db.scalar(
        select(Organization.agents_paused_at).where(Organization.id == actor.org_id)
    )
    return Facts(
        paused=paused_at is not None,
        enabled=_enabled(tool),
        # Telegram and e-mail handlers still check their own connection
        connected=await _connected(actor, tool, call),
        permission_id=await _permission(actor, tool, call),
        cap_left=await _cap_left(actor, tool, call),
    )


async def claim(actor: Actor, tool: Tool, call: Call) -> None:
    """The cap use of an allowed call; the ledger's locks of the check are still held (see
    ``_cap_left``), so this cannot fail unless the check was skipped."""
    if not _gate_claims(actor, call) or actor.user_id is None:
        return
    if await _claim_row(actor, tool, call.db, actor.user_id) == "capped":
        raise Denied("cap_reached")


async def record(actor: Actor, tool: Tool, call: Call, decision: Decision) -> None:
    run = getattr(call, "run", None)  # a flow step's Ctx carries its run
    call.db.add(
        AuthorityEvent(
            org_id=actor.org_id,
            actor_via=actor.via,
            agent_id=actor.agent_id,
            run_id=getattr(run, "id", None),
            session_id=getattr(call, "session_id", None),  # a work session's call
            tool_id=tool.id,
            outcome=decision.outcome,
            reason=decision.reason,
            permission_id=decision.permission_id,
        )
    )
    await call.db.flush()


def install() -> None:
    """Called once by the module that runs flow steps, which every process (API, worker, tools
    service) imports through ``packs``."""
    tool_calls.register_facts(facts, record)
    tool_calls.register_cap(claim)
