"""A user's links to outside accounts (ADR 0036): Telegram, Google; their own MCP servers and the
health checks of the tools those give (Daybook B12)."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id


class Connection(Base):
    """A user's link to an outside account (ADR 0036): one per user per provider. Telegram: pending
    until the person sends the one-time code to the platform bot, then active with their chat id.
    Google: pending until the OAuth answer comes back with the ``state`` whose hash is
    ``link_hash``, then active (tokens sealed in ``secrets``, never here); ``expired`` once Google
    refuses the token. Nothing here is a credential."""

    __tablename__ = "connections"
    __table_args__ = (
        CheckConstraint("provider IN ('telegram', 'google', 'mcp')", name="provider"),
        CheckConstraint("status IN ('pending', 'active', 'expired')", name="status"),
        CheckConstraint("reports IN ('all', 'problems', 'none')", name="reports"),
        UniqueConstraint("user_id", "provider"),
        Index("ix_connections_org_id", "org_id"),
        Index("ix_connections_link_hash", "link_hash"),
        Index(  # one account per chat, even when two polls race
            "uq_connections_active_chat",
            "provider",
            "chat_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    provider: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="pending"
    )
    link_hash: Mapped[str | None] = mapped_column(String(64))
    link_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    chat_id: Mapped[int | None] = mapped_column(BigInteger)
    calendar_id: Mapped[str | None] = mapped_column(
        String(255)
    )  # Google: the one calendar
    # Telegram only (ADR 0090): may the person chat with the Assistant there, and which reports go there
    chat_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("true")
    )
    reports: Mapped[str] = mapped_column(
        String(8), nullable=False, server_default="all"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TelegramUpdate(Base):
    """A message or a button press a linked person sent the platform's bot (ADR 0090), waiting for its
    job. ``update_id`` is Telegram's own: the same update is never handled twice. ``body`` is cleared
    once handled; the row goes after two days. Row-level security (0080)."""

    __tablename__ = "telegram_updates"
    __table_args__ = (
        CheckConstraint("kind IN ('message', 'button')", name="kind"),
        UniqueConstraint("update_id"),
        Index("ix_telegram_updates_org_id", "org_id"),
        Index("ix_telegram_updates_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    update_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    body: Mapped[str | None] = mapped_column(Text)
    # the bot's message whose button was pressed
    message_id: Mapped[int | None] = mapped_column(BigInteger)
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class McpServer(Base):
    """An MCP server a person added by URL. ``tools`` is the last list it gave (name, clipped
    description, inputs, read-only flag): text written by outsiders, fenced wherever a model reads
    it. Its token, if any, is sealed in ``secrets``. Row-level security (0061)."""

    __tablename__ = "mcp_servers"
    __table_args__ = (
        Index("ix_mcp_servers_org_id", "org_id"),
        UniqueConstraint("org_id", "url"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    tools: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ToolCheck(Base):
    """One health check of one tool of an org: ok, or a reason code. Kept 7 days. RLS (0061)."""

    __tablename__ = "tool_checks"
    __table_args__ = (
        Index("ix_tool_checks_org_id", "org_id"),
        Index("ix_tool_checks_org_id_tool_id_at", "org_id", "tool_id", "at"),
        Index("ix_tool_checks_at", "at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    tool_id: Mapped[str] = mapped_column(String(64), nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False)
    reason: Mapped[str] = mapped_column(String(24), nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
