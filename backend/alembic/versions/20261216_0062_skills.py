"""Skills and lessons (Daybook B10): `skills` (a named way of working, for one agent or all of them),
`skill_versions` (each edit is a new immutable version) and `lessons` (short notes the next session
of an agent or a work reads). Row-level security (ADR 0055).

Revision ID: 0062
Revises: 0060
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType
from typing import Any

import sqlalchemy as sa

from alembic import op

revision: str = "0062"
down_revision: str | None = "0060"  # lead: repoint to "0061" at merge
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("skills", "skill_versions", "lessons")


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _fk(name: str, target: str, nullable: bool = False) -> sa.Column[Any]:
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(target, ondelete="CASCADE"), nullable=nullable
    )


def _created() -> sa.Column[Any]:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        server_default=sa.text("now()"),
        nullable=False,
    )


def upgrade() -> None:
    op.create_table(
        "skills",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _fk("org_id", "organizations.id"),
        _fk("agent_id", "agents.id", nullable=True),  # null: every agent of the org
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("current_version", sa.Integer(), nullable=False),
        _created(),
        sa.CheckConstraint("char_length(name) BETWEEN 1 AND 80", name="name"),
        sa.CheckConstraint("current_version >= 1", name="current_version"),
    )
    op.create_index("ix_skills_org_id_agent_id", "skills", ["org_id", "agent_id"])
    op.create_table(
        "skill_versions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _fk("org_id", "organizations.id"),
        _fk("skill_id", "skills.id"),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("instructions", sa.String(), nullable=False),
        _created(),
        sa.UniqueConstraint("skill_id", "version"),
        sa.CheckConstraint("version >= 1", name="version"),
        sa.CheckConstraint(
            "char_length(instructions) BETWEEN 1 AND 4000", name="instructions"
        ),
    )
    op.create_index("ix_skill_versions_org_id", "skill_versions", ["org_id"])
    op.create_table(
        "lessons",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _fk("org_id", "organizations.id"),
        _fk("agent_id", "agents.id", nullable=True),
        _fk("work_id", "works.id", nullable=True),
        sa.Column("text", sa.String(), nullable=False),
        _created(),
        sa.CheckConstraint("char_length(text) BETWEEN 1 AND 500", name="text"),
        sa.CheckConstraint("agent_id IS NOT NULL OR work_id IS NOT NULL", name="scope"),
    )
    op.create_index("ix_lessons_org_id_created_at", "lessons", ["org_id", "created_at"])
    rls = _rls()
    rls.enable_rls(op, "skills")
    rls.enable_rls(op, "skill_versions")
    rls.enable_rls(op, "lessons")


def downgrade() -> None:
    for table in reversed(_TABLES):
        _rls().disable_rls(op, table)
        op.drop_table(table)
