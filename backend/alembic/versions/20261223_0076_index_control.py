"""documents.for_agents, users.index_new_papers: the person decides which papers are indexed (ADR 0080)

Revision ID: 0076
Revises: 0075
"""

import sqlalchemy as sa

from alembic import op

revision = "0076"
down_revision = "0075"
branch_labels = None
depends_on = None

COLUMNS = (("documents", "for_agents"), ("users", "index_new_papers"))


def upgrade() -> None:
    for table, name in COLUMNS:
        op.add_column(
            table,
            sa.Column(name, sa.Boolean, nullable=False, server_default=sa.true()),
        )


def downgrade() -> None:
    for table, name in COLUMNS:
        op.drop_column(table, name)
