"""Token limits: what each model call weighs (ADR 0068).

Revision ID: 0070
Revises: 0069
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0070"
down_revision: str | None = "0069"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "ai_calls",
        sa.Column("cached_tokens", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "ai_calls",
        sa.Column("units", sa.BigInteger(), server_default="0", nullable=False),
    )
    op.add_column(
        "ai_calls",
        sa.Column("estimated", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    # Earlier calls weigh their tokens, so today's limit is right on the day of the deploy.
    op.execute("UPDATE ai_calls SET units = input_tokens::bigint + output_tokens")
    op.create_check_constraint(
        op.f("ck_ai_calls_units"), "ai_calls", "units >= 0 AND cached_tokens >= 0"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_ai_calls_units"), "ai_calls", type_="check")
    op.drop_column("ai_calls", "estimated")
    op.drop_column("ai_calls", "units")
    op.drop_column("ai_calls", "cached_tokens")
