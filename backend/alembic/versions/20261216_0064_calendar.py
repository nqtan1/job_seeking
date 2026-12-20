"""Calendar blocks (Daybook B13): `calendar_blocks`, time set aside for a task, proposed in the app
or written to the person's Google Calendar. Row-level security (ADR 0055).

Revision ID: 0064
Revises: 0063
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa

from alembic import op

revision: str = "0064"
down_revision: str | None = "0063"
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
        "calendar_blocks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("ends_at > starts_at", name="span"),
        sa.CheckConstraint("status IN ('proposed', 'written')", name="status"),
        sa.CheckConstraint("char_length(title) BETWEEN 1 AND 200", name="title"),
    )
    op.create_index(
        "ix_calendar_blocks_org_id_user_id_starts_at",
        "calendar_blocks",
        ["org_id", "user_id", "starts_at"],
    )
    _rls().enable_rls(op, "calendar_blocks")


def downgrade() -> None:
    _rls().disable_rls(op, "calendar_blocks")
    op.drop_table("calendar_blocks")
