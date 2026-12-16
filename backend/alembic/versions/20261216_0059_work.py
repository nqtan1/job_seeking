"""Works and agent sessions (Daybook B6): `works`, `work_messages`, `sessions`, `session_steps`.
Row-level security (ADR 0055).

Revision ID: 0059
Revises: 0058
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0059"
down_revision: str | None = "0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("works", "sessions", "work_messages", "session_steps")


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _org() -> sa.Column[Any]:
    return sa.Column(
        "org_id",
        sa.Uuid(),
        sa.ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )


def _fk(
    name: str, target: str, ondelete: str, nullable: bool = False
) -> sa.Column[Any]:
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(target, ondelete=ondelete), nullable=nullable
    )


def _at(name: str, nullable: bool = False) -> sa.Column[Any]:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=None if nullable else sa.text("now()"),
        nullable=nullable,
    )


def upgrade() -> None:
    op.create_table(
        "works",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org(),
        _fk("user_id", "users.id", "CASCADE"),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("group_name", sa.String(64)),
        sa.Column("status", sa.String(16), server_default="open", nullable=False),
        _at("created_at"),
        sa.CheckConstraint("status IN ('open', 'done', 'archived')", name="status"),
    )
    op.create_index("ix_works_org_id_created_at", "works", ["org_id", "created_at"])
    op.create_table(
        "sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org(),
        _fk("work_id", "works.id", "CASCADE"),
        _fk("user_id", "users.id", "CASCADE"),
        _fk("agent_id", "agents.id", "CASCADE", nullable=True),
        sa.Column("status", sa.String(16), server_default="running", nullable=False),
        sa.Column("reason", sa.String(64)),
        sa.Column("stopped_by", sa.String(16)),
        sa.Column("ai_uses", sa.Integer(), server_default="0", nullable=False),
        _at("created_at"),
        _at("started_at"),
        _at("ended_at", nullable=True),
        sa.CheckConstraint(
            "status IN ('running', 'waiting', 'done', 'failed')", name="status"
        ),
        sa.CheckConstraint(
            "stopped_by IS NULL OR stopped_by IN ('steps', 'ai_uses', 'minutes', 'eur')",
            name="stopped_by",
        ),
    )
    op.create_index("ix_sessions_org_id", "sessions", ["org_id"])
    op.create_index("ix_sessions_work_id", "sessions", ["work_id"])
    op.create_table(
        "work_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org(),
        _fk("work_id", "works.id", "CASCADE"),
        _fk("session_id", "sessions.id", "SET NULL", nullable=True),
        sa.Column("role", sa.String(8), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        _at("created_at"),
        sa.CheckConstraint("role IN ('person', 'agent')", name="role"),
    )
    op.create_index("ix_work_messages_org_id", "work_messages", ["org_id"])
    op.create_index(
        "ix_work_messages_work_id_created_at",
        "work_messages",
        ["work_id", "created_at"],
    )
    op.create_table(
        "session_steps",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _org(),
        _fk("session_id", "sessions.id", "CASCADE"),
        sa.Column("n", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(16), server_default="queued", nullable=False),
        sa.Column("plan", JSONB()),
        sa.Column("tool_id", sa.String(64)),
        sa.Column("result", JSONB()),
        sa.Column("reason", sa.String(64)),
        _at("created_at"),
        _at("ended_at", nullable=True),
        sa.UniqueConstraint("session_id", "n"),
        sa.CheckConstraint(
            "state IN ('queued', 'planning', 'planned', 'acting', 'ok', 'failed', 'waiting')",
            name="state",
        ),
    )
    op.create_index("ix_session_steps_org_id", "session_steps", ["org_id"])
    for table in _TABLES:
        _rls().enable_rls(op, table)


def downgrade() -> None:
    for table in reversed(_TABLES):
        _rls().disable_rls(op, table)
        op.drop_table(table)
