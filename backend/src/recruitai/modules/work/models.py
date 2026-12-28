"""A piece of work (``works``), what the person and the agent said on it (``work_messages``), the
agent's runs on it (``sessions``), the steps of a run (``session_steps``), migration 0059; the
evidence and claims of a run or step (``evidence``, ``claims``), migration 0062. Both with
row-level security (ADR 0055): every query binds the org first."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    ARRAY,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id

# A session's own state; the reason it stopped is a reason code (01-contracts §5) or a tool's code.
SESSION_STATUSES = ("running", "waiting", "done", "failed")
# queued -> planning (model call) -> planned (its answer stored) -> acting (tool) -> ok | failed |
# waiting (the person must approve). A step is claimed by moving it out of a state, once.
STEP_STATES = ("queued", "planning", "planned", "acting", "ok", "failed", "waiting")
LIMITS = ("steps", "ai_uses", "minutes", "eur")


def _org() -> Mapped[uuid.UUID]:
    return mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )


def _created() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


class Work(Base):
    __tablename__ = "works"
    __table_args__ = (
        CheckConstraint(_in("status", ("open", "done", "archived")), name="status"),
        Index("ix_works_org_id_created_at", "org_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    group_name: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="open"
    )
    # library item ids (strings) the work's sessions search; null = the whole library (0067)
    scope: Mapped[list[str] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = _created()


class WorkMessage(Base):
    __tablename__ = "work_messages"
    __table_args__ = (
        CheckConstraint(_in("role", ("person", "agent")), name="role"),
        Index("ix_work_messages_org_id", "org_id"),
        Index("ix_work_messages_work_id_created_at", "work_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org()
    work_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("works.id", ondelete="CASCADE"), nullable=False
    )
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sessions.id", ondelete="SET NULL")
    )
    role: Mapped[str] = mapped_column(String(8), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = _created()


class WorkSession(Base):
    __tablename__ = "sessions"
    __table_args__ = (
        CheckConstraint(_in("status", SESSION_STATUSES), name="status"),
        CheckConstraint(
            f"stopped_by IS NULL OR {_in('stopped_by', LIMITS)}", name="stopped_by"
        ),
        Index("ix_sessions_org_id", "org_id"),
        Index("ix_sessions_work_id", "work_id"),
        Index("ix_sessions_parent_id", "parent_id"),
        CheckConstraint(
            "num_nonnulls(parent_id, parent_n, part, step_limit) IN (0, 4)", name="part"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org()
    work_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("works.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE")
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="running"
    )
    reason: Mapped[str | None] = mapped_column(String(64))
    stopped_by: Mapped[str | None] = mapped_column(String(16))  # the limit reached
    model: Mapped[str | None] = mapped_column(
        String(64)
    )  # the person's pick (ADR 0079)
    ai_uses: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    # an agent that does a part of another session's step ``parent_n`` (``agents``): its task, and
    # the model calls it may make
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sessions.id", ondelete="CASCADE")
    )
    parent_n: Mapped[int | None] = mapped_column(Integer)
    part: Mapped[str | None] = mapped_column(Text)
    step_limit: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()
    # the time limit counts from here: the start, or the person's last approval (their wait is not
    # the agent's working time)
    started_at: Mapped[datetime] = _created()
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SessionStep(Base):
    __tablename__ = "session_steps"
    __table_args__ = (
        UniqueConstraint("session_id", "n"),
        CheckConstraint(_in("state", STEP_STATES), name="state"),
        Index("ix_session_steps_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org()
    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sessions.id", ondelete="CASCADE"), nullable=False
    )
    n: Mapped[int] = mapped_column(Integer, nullable=False)  # 1, 2, ...
    state: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="queued"
    )
    # the model's answer for this step ({schema_version, done, tool, inputs, answer}), stored
    # before the tool runs so a crash never pays for it twice
    plan: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    tool_id: Mapped[str | None] = mapped_column(String(64))
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # the tool's answer
    reason: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = _created()
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# Evidence and claims (migration 0062) belong to one flow run or one session step and go with it.
_ONE_OWNER = "num_nonnulls(run_id, step_id) = 1"


def _run() -> Mapped[uuid.UUID | None]:
    return mapped_column(ForeignKey("flow_runs.id", ondelete="CASCADE"), index=True)


def _step() -> Mapped[uuid.UUID | None]:
    return mapped_column(ForeignKey("session_steps.id", ondelete="CASCADE"), index=True)


class Evidence(Base):
    """One quote from one source: a web page read now (its text is kept here, pages change) or a
    library document's page (``location`` = ``{page, boxes}``, the reader's cite point)."""

    __tablename__ = "evidence"
    __table_args__ = (
        CheckConstraint(_ONE_OWNER, name="owner"),
        CheckConstraint(
            "(kind = 'web' AND url IS NOT NULL AND source_text IS NOT NULL)"
            " OR (kind = 'library' AND document_id IS NOT NULL AND location IS NOT NULL)",
            name="source",
        ),
        Index("ix_evidence_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org()
    run_id: Mapped[uuid.UUID | None] = _run()
    step_id: Mapped[uuid.UUID | None] = _step()
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    url: Mapped[str | None] = mapped_column(String(2000))
    title: Mapped[str | None] = mapped_column(String(300))
    source_text: Mapped[str | None] = mapped_column(Text)
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    quote: Mapped[str] = mapped_column(Text, nullable=False)
    location: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = _created()


class Claim(Base):
    """A sentence the agent states, with the evidence it rests on. ``verified`` is set by code:
    every quote was found in its stored source. Unverified claims are kept, marked."""

    __tablename__ = "claims"
    __table_args__ = (
        CheckConstraint(_ONE_OWNER, name="owner"),
        Index("ix_claims_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org()
    run_id: Mapped[uuid.UUID | None] = _run()
    step_id: Mapped[uuid.UUID | None] = _step()
    text: Mapped[str] = mapped_column(Text, nullable=False)
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False)
    evidence_ids: Mapped[list[uuid.UUID]] = mapped_column(
        ARRAY(Uuid), nullable=False, server_default="{}"
    )
    created_at: Mapped[datetime] = _created()
