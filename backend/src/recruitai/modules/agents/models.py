"""Imports every agents sub-package's models so ``Base.metadata`` is complete
(``recruitai.models`` imports this module), and holds the authority tables (ADR 0054)."""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core import secrets as _secrets
from recruitai.core.db import Base
from recruitai.core.ids import new_id
from recruitai.modules.agents.connections import models as _connections
from recruitai.modules.agents.contacts import models as _contacts
from recruitai.modules.agents.flows import models as _flows
from recruitai.modules.agents.helpers import models as _helpers

__all__ = [
    "AuthorityEvent",
    "Permission",
    "ToolSetting",
    "_connections",
    "_contacts",
    "_flows",
    "_helpers",
    "_secrets",
]


class Permission(Base):
    """A standing permission: this tool may act on this target without asking, up to a daily
    number of uses, until it expires or is revoked. Applies only to agents at level 4."""

    __tablename__ = "permissions"
    __table_args__ = (
        CheckConstraint("daily_cap >= 1", name="daily_cap"),
        Index("ix_permissions_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE")
    )  # None: any agent
    tool_id: Mapped[str] = mapped_column(String(64), nullable=False)
    target: Mapped[str | None] = mapped_column(String)  # None: any target of the tool
    daily_cap: Mapped[int] = mapped_column(Integer, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AuthorityEvent(Base):
    """One decision of the gate: ids and codes only, never arguments or recipients."""

    __tablename__ = "authority_events"
    __table_args__ = (
        Index("ix_authority_events_org_id_at", "org_id", "at"),
        Index("ix_authority_events_permission_id_at", "permission_id", "at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    actor_via: Mapped[str] = mapped_column(String(16), nullable=False)
    agent_id: Mapped[uuid.UUID | None] = mapped_column()
    run_id: Mapped[uuid.UUID | None] = mapped_column()
    session_id: Mapped[uuid.UUID | None] = mapped_column()
    tool_id: Mapped[str] = mapped_column(String(64), nullable=False)
    outcome: Mapped[str] = mapped_column(String(8), nullable=False)
    reason: Mapped[str] = mapped_column(String(24), nullable=False)
    permission_id: Mapped[uuid.UUID | None] = mapped_column()


class ToolSetting(Base):
    """The values a person set for one tool (ADR 0056). Secret fields are not here: they live
    sealed in ``secrets`` under ``<tool_id>.<key>``. Row-level security (0056)."""

    __tablename__ = "tool_settings"

    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    tool_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    values: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
