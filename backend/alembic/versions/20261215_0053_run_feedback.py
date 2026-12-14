"""``flow_runs.rating / feedback / rated_at``: the person's verdict on a run's result, read
back by the flow's next AI steps (ADR 0052). And ``conversations.candidate_id`` becomes optional:
a user without a CV has an Assistant inbox too (ADR 0053).

Downgrade deletes the conversations that have no candidate (their messages and cards with them).

Revision ID: 0053
Revises: 0052
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0053"
down_revision: str | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("flow_runs", sa.Column("rating", sa.SmallInteger(), nullable=True))
    op.add_column("flow_runs", sa.Column("feedback", sa.Text(), nullable=True))
    op.add_column(
        "flow_runs", sa.Column("rated_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(
        op.f("ck_flow_runs_rating"), "flow_runs", "rating IN (-1, 1)"
    )
    op.alter_column(
        "conversations", "candidate_id", existing_type=sa.Uuid(), nullable=True
    )


def downgrade() -> None:
    op.execute("DELETE FROM conversations WHERE candidate_id IS NULL")
    op.alter_column(
        "conversations", "candidate_id", existing_type=sa.Uuid(), nullable=False
    )
    # the check constraint goes with its column
    op.drop_column("flow_runs", "rated_at")
    op.drop_column("flow_runs", "feedback")
    op.drop_column("flow_runs", "rating")
