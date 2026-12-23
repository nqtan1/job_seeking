"""An agent's reviewer: the higher agent that decides its waiting steps (ADR 0066).

Revision ID: 0069
Revises: 0068
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0069"
down_revision: str | None = "0068"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agents",
        sa.Column(
            "reviewer_id",
            sa.Uuid(),
            sa.ForeignKey("agents.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_check_constraint(
        "ck_agents_reviewer", "agents", "reviewer_id IS NULL OR reviewer_id <> id"
    )


def downgrade() -> None:
    op.drop_constraint("ck_agents_reviewer", "agents", type_="check")
    op.drop_column("agents", "reviewer_id")
