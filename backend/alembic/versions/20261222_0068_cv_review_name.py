"""A CV review's name, chosen by the person (null = unnamed, shown by its date).

Revision ID: 0068
Revises: 0067
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0068"
down_revision: str | None = "0067"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cv_reviews", sa.Column("name", sa.String(80), nullable=True))


def downgrade() -> None:
    op.drop_column("cv_reviews", "name")
