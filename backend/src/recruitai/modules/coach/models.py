"""``conversations``, ``messages`` (ADR 0016), ``coach_actions`` (ADR 0042) and ``chat_files`` (ADR 0073). ``org_id`` is repeated
so queries and privacy deletion filter by tenant directly; a conversation outlives its job (``SET NULL``)."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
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


class Conversation(Base):
    __tablename__ = "conversations"
    __table_args__ = (
        Index("ix_conversations_org_id_started_at", "org_id", "started_at"),
        CheckConstraint("kind IN ('chat', 'assistant')", name="kind"),
        Index(  # one Assistant conversation per org (orgs are personal, ADR 0008)
            "uq_conversations_org_id_assistant",
            "org_id",
            unique=True,
            postgresql_where=text("kind = 'assistant'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # null: the Assistant inbox of a user with no CV (ADR 0053)
    candidate_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("candidate_profiles.id", ondelete="CASCADE")
    )
    job_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("job_postings.id", ondelete="SET NULL")
    )
    # the helper chatted with (ADR 0039); null = the default coach
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", ondelete="SET NULL")
    )
    # the flow chatted with (ADR 0070): its agents are the team; null = not a flow's chat
    flow_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("flows.id", ondelete="SET NULL")
    )
    # where the library is searched: ids of collections and items (ADR 0081); null = all of it
    scope: Mapped[list[str] | None] = mapped_column(JSONB)
    # a turn is being answered, on the web or on Telegram: no other starts before this (ADR 0090)
    busy_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # 'assistant': the inbox where run results and reminders land (ADR 0042, ``coach/inbox.py``)
    kind: Mapped[str] = mapped_column(String(16), nullable=False, server_default="chat")
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="role"),
        Index(
            "ix_messages_conversation_id_created_at", "conversation_id", "created_at"
        ),
        Index("ix_messages_org_id_created_at", "org_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False
    )
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # Assistant rows only: what the reply was grounded in (``schemas.MessageMeta``, schema_version 1).
    meta: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class CoachAction(Base):
    """A write (or AI-spending) tool call the chat proposed: it runs only when the user confirms
    it (``POST .../actions/{id}``). ``args`` are the tool's inputs as checked text; ``summary`` is
    built by the server, never by the model. Goes with its conversation."""

    __tablename__ = "coach_actions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'done', 'cancelled', 'failed', 'expired')",
            name="status",
        ),
        Index("ix_coach_actions_org_id_conversation_id", "org_id", "conversation_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False
    )
    # the job in focus when it was proposed: confirm runs on that job, whatever is in focus then
    job_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("job_postings.id", ondelete="SET NULL")
    )
    tool: Mapped[str] = mapped_column(String(64), nullable=False)
    args: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    summary: Mapped[str] = mapped_column(String(300), nullable=False)
    untrusted: Mapped[bool] = mapped_column(Boolean, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="pending"
    )
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    code: Mapped[str | None] = mapped_column(String(64))
    schema_version: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="1"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AnswerRating(Base):
    """A person's thumbs up or down on an answer (ADR 0086), never the answer's text. It outlives an
    answer that was written again (``message_id`` null), not its chat. Row-level security (0055)."""

    __tablename__ = "answer_ratings"
    __table_args__ = (
        UniqueConstraint("message_id", "user_id"),
        CheckConstraint("rating IN (-1, 1)", name="rating"),
        CheckConstraint(
            "reason IN ('wrong', 'too_long', 'missed', 'bad_source', 'other')",
            name="reason",
        ),
        Index(
            "ix_answer_ratings_org_id_user_id_created_at",
            "org_id",
            "user_id",
            "created_at",
        ),
        Index("ix_answer_ratings_conversation_id", "conversation_id"),
        Index("ix_answer_ratings_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False
    )
    message_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL")
    )
    rating: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(String(300))
    prompt_version: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ChatFile(Base):
    """A file shared in one chat (ADR 0073) or one work (ADR 0079): only that one reads it, and it
    goes with it. No message (``sent_with``): uploaded, not sent yet (swept after a day). ``text``: what was read from
    it at upload, empty for an image or a scan. Row-level security (ADR 0055)."""

    __tablename__ = "chat_files"
    __table_args__ = (
        CheckConstraint("size >= 0", name="size"),
        CheckConstraint("pages >= 1", name="pages"),
        CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name="sha256"),
        CheckConstraint("char_length(text) <= 400000", name="text"),
        CheckConstraint("num_nonnulls(conversation_id, work_id) = 1", name="home"),
        Index(
            "ix_chat_files_conversation_id_created_at", "conversation_id", "created_at"
        ),
        Index("ix_chat_files_org_id_created_at", "org_id", "created_at"),
        Index("ix_chat_files_message_id", "message_id"),
        Index("ix_chat_files_work_id_created_at", "work_id", "created_at"),
        Index("ix_chat_files_work_message_id", "work_message_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE")
    )
    message_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL")
    )
    work_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("works.id", ondelete="CASCADE")
    )
    work_message_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("work_messages.id", ondelete="SET NULL")
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    mime: Mapped[str] = mapped_column(String(100), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)  # as uploaded
    storage_key: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    pages: Mapped[int] = mapped_column(Integer, nullable=False)
    truncated: Mapped[bool] = mapped_column(Boolean, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    @property
    def sent_with(self) -> uuid.UUID | None:
        return self.message_id or self.work_message_id
