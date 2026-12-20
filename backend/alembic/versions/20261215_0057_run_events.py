"""Run events (ADR 0057): the steps of a live run, one row per change, read by the SSE route.
Row-level security (ADR 0055). Kept 30 days.

Revision ID: 0057
Revises: 0056
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0057"
down_revision: str | None = "0056"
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


def upgrade() -> None:
    op.create_table(
        "run_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("type", sa.String(8), nullable=False),
        sa.Column("step", JSONB(), nullable=False),
        sa.Column(
            "at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("kind IN ('flow', 'session')", name="kind"),
        sa.CheckConstraint("type IN ('step', 'review', 'done', 'error')", name="type"),
    )
    op.create_index("ix_run_events_org_id", "run_events", ["org_id"])
    op.create_index(
        "ix_run_events_kind_run_id_id", "run_events", ["kind", "run_id", "id"]
    )
    op.create_index("ix_run_events_at", "run_events", ["at"])
    _rls().enable_rls(op, "run_events")


def downgrade() -> None:
    _rls().disable_rls(op, "run_events")
    op.drop_table("run_events")
