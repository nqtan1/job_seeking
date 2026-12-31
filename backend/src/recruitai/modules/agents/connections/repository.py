"""SQL for connections (ADR 0036), MCP servers and tool checks. The last two have row-level
security: their callers bind the org first (``core.db.bind_org``)."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.ids import new_id
from recruitai.modules.agents.connections.models import (
    Connection,
    McpServer,
    TelegramUpdate,
    ToolCheck,
)


async def list_for_user(
    session: AsyncSession, *, org_id: UUID, user_id: UUID
) -> list[Connection]:
    rows = await session.execute(
        select(Connection)
        .where(Connection.org_id == org_id, Connection.user_id == user_id)
        .order_by(Connection.created_at)
    )
    return list(rows.scalars())


async def get(
    session: AsyncSession, *, org_id: UUID, user_id: UUID, provider: str
) -> Connection | None:
    return (
        await session.execute(
            select(Connection).where(
                Connection.org_id == org_id,
                Connection.user_id == user_id,
                Connection.provider == provider,
            )
        )
    ).scalar_one_or_none()


async def expire(session: AsyncSession, row: Connection) -> bool:
    """The provider refused this link's token. True for the one caller that ends it: another may have
    been refused at the same time, or the person has connected again since ``row`` was read."""
    ended = await session.execute(
        update(Connection)
        .where(
            Connection.id == row.id,
            Connection.status == "active",
            Connection.connected_at.is_not_distinct_from(row.connected_at),
        )
        .values(status="expired")
        .returning(Connection.id)
    )
    return ended.first() is not None


async def active_users(
    session: AsyncSession, *, provider: str
) -> list[tuple[UUID, UUID]]:
    """(org, user) of every working connection, for the daily check."""
    rows = await session.execute(
        select(Connection.org_id, Connection.user_id)
        .where(Connection.provider == provider, Connection.status == "active")
        .order_by(Connection.id)
    )
    return [(o, u) for o, u in rows.all()]


async def pending_by_hash(
    session: AsyncSession, *, provider: str, link_hash: str, now: datetime
) -> Connection | None:
    """The link code is the credential: found by its hash, and only while it is still valid."""
    return (
        await session.execute(
            select(Connection).where(
                Connection.provider == provider,
                Connection.status == "pending",
                Connection.link_hash == link_hash,
                Connection.link_expires_at > now,
            )
        )
    ).scalar_one_or_none()


async def chat_is_linked(session: AsyncSession, *, provider: str, chat_id: int) -> bool:
    return (
        await session.execute(
            select(Connection.id).where(
                Connection.provider == provider,
                Connection.status == "active",
                Connection.chat_id == chat_id,
            )
        )
    ).first() is not None


async def by_chat(
    session: AsyncSession, *, provider: str, chat_id: int
) -> Connection | None:
    """Across organizations: the chat id is how an incoming message says who it is from."""
    return (
        await session.execute(
            select(Connection).where(
                Connection.provider == provider,
                Connection.status == "active",
                Connection.chat_id == chat_id,
            )
        )
    ).scalar_one_or_none()


async def add_update(session: AsyncSession, **values: Any) -> UUID | None:
    """None: this update was already stored."""
    return await session.scalar(
        pg_insert(TelegramUpdate)
        .values(id=new_id(), **values)
        .on_conflict_do_nothing(index_elements=["update_id"])
        .returning(TelegramUpdate.id)
    )


async def lock_update(
    session: AsyncSession, *, org_id: UUID, row_id: UUID
) -> TelegramUpdate | None:
    """The row, only while nobody has taken it."""
    return await session.scalar(
        select(TelegramUpdate)
        .where(
            TelegramUpdate.id == row_id,
            TelegramUpdate.org_id == org_id,
            TelegramUpdate.handled_at.is_(None),
        )
        .with_for_update()
    )


async def updates_for_org(
    session: AsyncSession, *, org_id: UUID
) -> list[TelegramUpdate]:
    rows = await session.execute(
        select(TelegramUpdate)
        .where(TelegramUpdate.org_id == org_id)
        .order_by(TelegramUpdate.created_at)
    )
    return list(rows.scalars())


async def delete_updates_older_than(session: AsyncSession, *, cutoff: datetime) -> int:
    """Across every org (the caller bypasses row-level security)."""
    result = await session.execute(
        delete(TelegramUpdate).where(TelegramUpdate.created_at < cutoff)
    )
    return int(getattr(result, "rowcount", 0))


async def add(session: AsyncSession, connection: Connection) -> Connection:
    session.add(connection)
    await session.flush()
    return connection


async def delete_for_user(
    session: AsyncSession, *, org_id: UUID, user_id: UUID, provider: str
) -> int:
    result = await session.execute(
        delete(Connection).where(
            Connection.org_id == org_id,
            Connection.user_id == user_id,
            Connection.provider == provider,
        )
    )
    return int(getattr(result, "rowcount", 0))


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[Connection]:
    rows = await session.execute(select(Connection).where(Connection.org_id == org_id))
    return list(rows.scalars())


async def delete_by_chat(session: AsyncSession, *, provider: str, chat_id: int) -> int:
    result = await session.execute(
        delete(Connection).where(
            Connection.provider == provider,
            Connection.status == "active",
            Connection.chat_id == chat_id,
        )
    )
    return int(getattr(result, "rowcount", 0))


async def servers(session: AsyncSession, *, org_id: UUID) -> list[McpServer]:
    rows = await session.execute(
        select(McpServer)
        .where(McpServer.org_id == org_id)
        .order_by(McpServer.created_at)
    )
    return list(rows.scalars())


async def server(
    session: AsyncSession, *, org_id: UUID, server_id: UUID
) -> McpServer | None:
    return (
        await session.execute(
            select(McpServer).where(
                McpServer.org_id == org_id, McpServer.id == server_id
            )
        )
    ).scalar_one_or_none()


async def delete_server(session: AsyncSession, *, org_id: UUID, server_id: UUID) -> int:
    result = await session.execute(
        delete(McpServer).where(McpServer.org_id == org_id, McpServer.id == server_id)
    )
    return int(getattr(result, "rowcount", 0))


async def latest_checks(session: AsyncSession, *, org_id: UUID) -> list[ToolCheck]:
    """The newest check of each tool of the org."""
    rows = await session.execute(
        select(ToolCheck)
        .where(ToolCheck.org_id == org_id)
        .ext(distinct_on(ToolCheck.tool_id))
        .order_by(ToolCheck.tool_id, ToolCheck.at.desc(), ToolCheck.id.desc())
    )
    return list(rows.scalars())


async def checks_for_org(session: AsyncSession, *, org_id: UUID) -> list[ToolCheck]:
    rows = await session.execute(
        select(ToolCheck).where(ToolCheck.org_id == org_id).order_by(ToolCheck.at)
    )
    return list(rows.scalars())


async def delete_checks_older_than(session: AsyncSession, *, cutoff: datetime) -> int:
    """Retention, across every org (the caller bypasses row-level security)."""
    result = await session.execute(delete(ToolCheck).where(ToolCheck.at < cutoff))
    return int(getattr(result, "rowcount", 0))


async def count_servers(session: AsyncSession, *, org_id: UUID) -> int:
    """After a per-org lock (released at commit): two adds cannot both take the last slot."""
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(f"mcp:{org_id}", 0)))
    )
    return int(
        await session.scalar(
            select(func.count(McpServer.id)).where(McpServer.org_id == org_id)
        )
        or 0
    )
