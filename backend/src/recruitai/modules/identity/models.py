"""Identity tables (ARCHITECTURE.md §4.3, ADR 0008). ``role``/``kind`` are constrained varchars,
not native enums, so adding a value is an ordinary migration."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    UniqueConstraint,
    false,
    func,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id


class Organization(Base):
    __tablename__ = "organizations"
    __table_args__ = (CheckConstraint("kind IN ('personal', 'company')", name="kind"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    # "Pause all agents" (ADR 0054): while set, nothing that writes or sends runs.
    agents_paused_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("language IN ('en', 'fr', 'vi')", name="language"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    # UNIQUE: provisioning is an atomic INSERT ... ON CONFLICT (firebase_uid).
    firebase_uid: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    email: Mapped[str] = mapped_column(String, nullable=False)
    # From the sign-in token: only a verified address may be shown to outsiders (ADR 0032).
    email_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=false()
    )
    display_name: Mapped[str | None] = mapped_column(String)
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deletion_warned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # When the "radars pause soon" notice was sent (ADR 0024); older than last_active_at = stale.
    radar_notice_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Set by an admin: every request of a blocked user is refused (core/tenancy.py).
    blocked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # "Sign out of all devices": ID tokens minted before it are refused (core/tenancy.py, ADR 0049).
    sessions_revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    # Daily digest of follow-ups and interviews (identity/service.send_application_reminders).
    email_reminders: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=true()
    )
    # New papers are indexed for the agents by themselves (ADR 0080).
    index_new_papers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=true()
    )
    # Optional weekly application goal, mentioned in the Monday digest (null = off).
    weekly_goal: Mapped[int | None] = mapped_column(SmallInteger)
    # UI, AI answers and e-mails all follow it (core/language.py).
    language: Mapped[str] = mapped_column(
        String(2), nullable=False, server_default="en"
    )
    # Saved filters of the Jobs screen: kept with the account, not in one browser.
    job_views: Mapped[list[dict[str, str]]] = mapped_column(
        JSONB, nullable=False, server_default="[]"
    )
    # The blocks of Today, as the person arranged them (ADR 0074); null = the standard page.
    today_blocks: Mapped[list[dict[str, Any]] | None] = mapped_column(
        JSONB(none_as_null=True)
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("org_id", "user_id"),
        CheckConstraint("role IN ('owner', 'recruiter', 'member')", name="role"),
        Index("ix_memberships_org_id_created_at", "org_id", "created_at"),
        Index("ix_memberships_user_id", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AdminAction(Base):
    """Who did what to whom (ADR 0019): ids only, no personal data. The ids go to NULL if either
    user is deleted, so the row never keeps anyone's identity."""

    __tablename__ = "admin_actions"
    __table_args__ = (CheckConstraint("action IN ('block', 'unblock')", name="action"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    admin_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    target_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
