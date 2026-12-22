"""User-defined helpers (ADR 0031): the stable ``agents`` identity and its immutable ``agent_versions``."""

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
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.core.db import Base
from recruitai.core.ids import new_id


class Agent(Base):
    __tablename__ = "agents"
    __table_args__ = (
        CheckConstraint("current_version >= 1", name="current_version"),
        CheckConstraint("char_length(name) BETWEEN 1 AND 80", name="name"),
        CheckConstraint("level BETWEEN 0 AND 4", name="level"),
        Index("ix_agents_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    avatar: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    # Compare-and-set target for edits (a stale editor gets 409, never an overwrite).
    current_version: Mapped[int] = mapped_column(Integer, nullable=False)
    # Authority A0-A4 (ADR 0054): how far it may act. 3 = acts with the person's OK.
    level: Mapped[int] = mapped_column(SmallInteger, nullable=False, server_default="3")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The higher agent that decides this one's waiting steps (ADR 0066); null = the person does.
    reviewer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class AgentVersion(Base):
    __tablename__ = "agent_versions"
    __table_args__ = (
        UniqueConstraint("agent_id", "version"),
        CheckConstraint("version >= 1", name="version"),
        CheckConstraint(
            "char_length(instructions) <= 4000 AND (role <> 'custom' OR char_length(instructions) >= 1)",
            name="instructions",
        ),
        CheckConstraint(
            "role IN ('custom', 'letter', 'interview', 'cv_advice')", name="role"
        ),
        CheckConstraint("model_tier IN ('fast', 'smart')", name="model_tier"),
        Index("ix_agent_versions_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    agent_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="custom"
    )
    instructions: Mapped[str] = mapped_column(String, nullable=False)
    model_tier: Mapped[str] = mapped_column(String(8), nullable=False)
    inputs: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    context_sources: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    output_spec: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    # registry ids of the tools it may call in chat (ADR 0039)
    tools: Mapped[list[str]] = mapped_column(JSONB, nullable=False, server_default="[]")
    # it may also call its read tools in its runs (helpers.runner.usable)
    run_tools: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    note: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    schema_version: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="1"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Skill(Base):
    """A named way of working (migration 0063): for one agent, or every agent when ``agent_id``
    is null. Each edit is a new ``skill_versions`` row; a session reads the current one.
    Row-level security (ADR 0055)."""

    __tablename__ = "skills"
    __table_args__ = (
        CheckConstraint("char_length(name) BETWEEN 1 AND 200", name="name"),
        CheckConstraint("current_version >= 1", name="current_version"),
        Index("ix_skills_org_id_agent_id", "org_id", "agent_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    current_version: Mapped[int] = mapped_column(Integer, nullable=False)
    enabled: Mapped[bool] = mapped_column(
        Boolean, server_default=text("true"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class SkillVersion(Base):
    __tablename__ = "skill_versions"
    __table_args__ = (
        UniqueConstraint("skill_id", "version"),
        CheckConstraint("version >= 1", name="version"),
        CheckConstraint(
            "char_length(instructions) BETWEEN 1 AND 6000", name="instructions"
        ),
        Index("ix_skill_versions_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    skill_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("skills.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    instructions: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Lesson(Base):
    """A short note the next session reads: about an agent, a work, or both (migration 0063)."""

    __tablename__ = "lessons"
    __table_args__ = (
        CheckConstraint("char_length(text) BETWEEN 1 AND 500", name="text"),
        CheckConstraint("agent_id IS NOT NULL OR work_id IS NOT NULL", name="scope"),
        Index("ix_lessons_org_id_created_at", "org_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE")
    )
    work_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("works.id", ondelete="CASCADE")
    )
    text: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
