"""``todos``: the person's own checklist on Today (ADR 0075). A line is typed, or taken from another
block (a review that waits, a follow-up due); it then keeps its title and where it opens."""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id


class Todo(Base):
    __tablename__ = "todos"
    __table_args__ = (
        Index("ix_todos_org_id_user_id_created_at", "org_id", "user_id", "created_at"),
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
    link: Mapped[str | None] = mapped_column(String(1000))  # a path of the app
    source: Mapped[str | None] = mapped_column(String(200))  # the line it came from
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
