"""``diary_pages`` and ``diary_settings`` (ADR 0077). A page keeps its own copy of its facts in
``data`` (runs are swept after 30 days), next to the story told from them."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id

SCHEMA_VERSION = 1


class DiaryPage(Base):
    __tablename__ = "diary_pages"
    __table_args__ = (
        CheckConstraint("period IN ('day', 'week', 'month')", name="period"),
        CheckConstraint(
            "status IN ('writing', 'ready', 'quiet', 'failed')", name="status"
        ),
        UniqueConstraint(
            "org_id",
            "user_id",
            "period",
            "starts_on",
            name="uq_diary_pages_org_id_user_id_period_starts_on",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    period: Mapped[str] = mapped_column(String(8), nullable=False)
    starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    ends_on: Mapped[date] = mapped_column(Date, nullable=False)  # the last day
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(8), nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(64))
    data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    schema_version: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="1"
    )
    edited_summary: Mapped[str | None] = mapped_column(Text)
    own_words: Mapped[str] = mapped_column(Text, nullable=False, server_default="")
    # the one job allowed to finish this page: an older one writes nothing
    task_run_id: Mapped[uuid.UUID | None] = mapped_column()
    writing_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    written_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DiaryPrefs(Base):
    __tablename__ = "diary_settings"

    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    automatic: Mapped[bool] = mapped_column(nullable=False, server_default="false")
    full_days: Mapped[bool] = mapped_column(nullable=False, server_default="true")
    include_calendar: Mapped[bool] = mapped_column(
        nullable=False, server_default="false"
    )
    include_chats: Mapped[bool] = mapped_column(nullable=False, server_default="false")
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    ticked_on: Mapped[date | None] = mapped_column(Date)  # the tick's claim
