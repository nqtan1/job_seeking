"""users.today_blocks: the blocks of the Today page as the person arranged them (ADR 0074)

Revision ID: 0074
Revises: 0073
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0074"
down_revision = "0073"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("today_blocks", JSONB, nullable=True))


def downgrade() -> None:
    op.drop_column("users", "today_blocks")
