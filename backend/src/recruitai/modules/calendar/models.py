"""``calendar_blocks``: time a person (or their agent) set aside for a task. ``proposed`` blocks
live only in the app; ``written`` ones are events in the person's Google Calendar, whose event id
is the block's own id (so Google itself refuses a second copy). Times are UTC."""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id


class CalendarBlock(Base):
    __tablename__ = "calendar_blocks"
    __table_args__ = (
        Index(
            "ix_calendar_blocks_org_id_user_id_starts_at",
            "org_id",
            "user_id",
            "starts_at",
        ),
        CheckConstraint("ends_at > starts_at", name="span"),
        CheckConstraint("status IN ('proposed', 'written')", name="status"),
        CheckConstraint("char_length(title) BETWEEN 1 AND 200", name="title"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="proposed")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
