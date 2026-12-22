"""Chat with a flow (ADR 0070): conversations.flow_id (null = not a flow's chat).

Revision ID: 0071
Revises: 0070
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0071"
down_revision: str | None = "0070"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("conversations", sa.Column("flow_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_conversations_flow_id_flows",
        "conversations",
        "flows",
        ["flow_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_conversations_flow_id_flows", "conversations", type_="foreignkey"
    )
    op.drop_column("conversations", "flow_id")
