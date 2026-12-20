"""User secrets and per-tool settings (ADR 0056): ``secrets`` (sealed values, names visible) and
``tool_settings`` (the values a person set for a tool). Both with row-level security (ADR 0055).

Revision ID: 0056
Revises: 0055
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0056"
down_revision: str | None = "0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade() -> None:
    org = sa.ForeignKey("organizations.id", ondelete="CASCADE")
    op.create_table(
        "secrets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), org, nullable=False),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("key_version", sa.SmallInteger(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("rotated_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_secrets_org_id", "secrets", ["org_id"])
    op.create_index(
        "uq_secrets_org_id_name", "secrets", ["org_id", "name"], unique=True
    )
    op.create_table(
        "tool_settings",
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("tool_id", sa.String(64), primary_key=True),
        sa.Column("values", JSONB(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    _rls().enable_rls(op, "secrets")
    _rls().enable_rls(op, "tool_settings")


def downgrade() -> None:
    _rls().disable_rls(op, "tool_settings")
    _rls().disable_rls(op, "secrets")
    op.drop_table("tool_settings")
    op.drop_table("secrets")
