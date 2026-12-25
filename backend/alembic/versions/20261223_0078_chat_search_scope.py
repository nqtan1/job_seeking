"""conversations.scope: where a chat searches the library (ADR 0081)

Revision ID: 0078
Revises: 0077
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0078"
down_revision = "0077"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("conversations", sa.Column("scope", JSONB, nullable=True))


def downgrade() -> None:
    op.drop_column("conversations", "scope")
