"""The diary (ADR 0077): `diary_pages` (a day, week or month: a copy of its facts and the story)
and `diary_settings` (one per person). Row-level security (ADR 0055).

Revision ID: 0075
Revises: 0074
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0075"
down_revision: str | None = "0074"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _owner(name: str, table: str, *, primary_key: bool = False) -> "sa.Column[Any]":
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey(f"{table}.id", ondelete="CASCADE"),
        primary_key=primary_key,
        nullable=False,
    )


def _flag(name: str, default: str) -> "sa.Column[Any]":
    return sa.Column(
        name, sa.Boolean(), server_default=sa.text(default), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "diary_pages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _owner("org_id", "organizations"),
        _owner("user_id", "users"),
        sa.Column("period", sa.String(8), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("status", sa.String(8), nullable=False),
        sa.Column("error_code", sa.String(64), nullable=True),
        sa.Column("data", JSONB, nullable=True),
        sa.Column("schema_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("edited_summary", sa.Text(), nullable=True),
        sa.Column("own_words", sa.Text(), nullable=False, server_default=""),
        sa.Column("task_run_id", sa.Uuid(), nullable=True),
        sa.Column("writing_since", sa.DateTime(timezone=True), nullable=True),
        sa.Column("written_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("period IN ('day', 'week', 'month')", name="period"),
        sa.CheckConstraint(
            "status IN ('writing', 'ready', 'quiet', 'failed')", name="status"
        ),
        sa.UniqueConstraint(
            "org_id",
            "user_id",
            "period",
            "starts_on",
            name="uq_diary_pages_org_id_user_id_period_starts_on",
        ),
    )
    op.create_table(
        "diary_settings",
        _owner("org_id", "organizations", primary_key=True),
        _owner("user_id", "users", primary_key=True),
        _flag("automatic", "false"),
        _flag("full_days", "true"),
        _flag("include_calendar", "false"),
        _flag("include_chats", "false"),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("ticked_on", sa.Date(), nullable=True),
    )
    rls = _rls()
    # names spelled out: tests/unit/test_repository_tenancy.py reads them
    rls.enable_rls(op, "diary_pages")
    rls.enable_rls(op, "diary_settings")


def downgrade() -> None:
    for table in ("diary_settings", "diary_pages"):
        _rls().disable_rls(op, table)
        op.drop_table(table)
