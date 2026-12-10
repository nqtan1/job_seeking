"""flow_run_steps.events + attempt (ADR 0045): what happened inside an agent step (ids, status,
timing, and per tool call a plain-text detail of at most 300 chars: untrusted, exported and
deleted with the run, never logged), and a claim number so a stale worker cannot write a re-claimed step.

Revision ID: 0050
Revises: 0049
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0050"
down_revision: str | None = "0049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "flow_run_steps",
        sa.Column(
            "events",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "flow_run_steps",
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("flow_run_steps", "attempt")
    op.drop_column("flow_run_steps", "events")
