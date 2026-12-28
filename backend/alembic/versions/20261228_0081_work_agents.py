"""Agents that share a work: a session may be a part of another one's step, with its own task and its
share of the model calls.

Revision ID: 0081
Revises: 0080
"""

import sqlalchemy as sa

from alembic import op

revision = "0081"
down_revision = "0080"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "sessions",
        sa.Column(
            "parent_id", sa.Uuid(), sa.ForeignKey("sessions.id", ondelete="CASCADE")
        ),
    )
    op.add_column("sessions", sa.Column("parent_n", sa.Integer()))
    op.add_column("sessions", sa.Column("part", sa.Text()))
    op.add_column("sessions", sa.Column("step_limit", sa.Integer()))
    op.create_check_constraint(
        "part",
        "sessions",
        "num_nonnulls(parent_id, parent_n, part, step_limit) IN (0, 4)",
    )
    op.create_index("ix_sessions_parent_id", "sessions", ["parent_id"])


def downgrade() -> None:
    # a part means nothing without its columns: it would show as a session of its own
    op.execute("SELECT set_config('app.bypass', 'on', true)")  # row-level security
    op.execute("DELETE FROM sessions WHERE parent_id IS NOT NULL")
    op.execute("SELECT set_config('app.bypass', '', true)")
    op.drop_index("ix_sessions_parent_id", "sessions")
    op.drop_constraint("part", "sessions", type_="check")
    for column in ("step_limit", "part", "parent_n", "parent_id"):
        op.drop_column("sessions", column)
