"""The Assistant as chief (ADR 0090): flow_plans, telegram_updates, one turn at a time in a chat, and what
a linked Telegram is used for. Row-level security on the new tables (0055).

Revision ID: 0080
Revises: 0079
"""

import importlib.util
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa

from alembic import op

revision = "0080"
down_revision = "0079"
branch_labels = None
depends_on = None


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _ref(
    name: str, target: str, *, gone: str = "CASCADE", null: bool = False
) -> sa.Column:
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(target, ondelete=gone), nullable=null
    )


def _at(name: str, *, null: bool = False) -> sa.Column:
    default = None if null else sa.text("now()")
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=default, nullable=null
    )


def upgrade() -> None:
    op.create_table(
        "flow_plans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _ref("org_id", "organizations.id"),
        _ref("user_id", "users.id"),
        _ref("flow_id", "flows.id"),
        sa.Column("goal", sa.String(1000), nullable=False),
        sa.Column("ai_per_day", sa.Integer(), nullable=False),
        _at("created_at"),
        sa.UniqueConstraint("flow_id"),
        sa.CheckConstraint("ai_per_day >= 0", name="ai_per_day"),
    )
    op.create_index("ix_flow_plans_org_id", "flow_plans", ["org_id"])
    _rls().enable_rls(op, "flow_plans")
    op.create_table(
        "telegram_updates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _ref("org_id", "organizations.id"),
        _ref("user_id", "users.id"),
        sa.Column("update_id", sa.BigInteger(), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column("message_id", sa.BigInteger(), nullable=True),
        _at("handled_at", null=True),
        _at("created_at"),
        sa.UniqueConstraint("update_id"),
        sa.CheckConstraint("kind IN ('message', 'button')", name="kind"),
    )
    op.create_index("ix_telegram_updates_org_id", "telegram_updates", ["org_id"])
    op.create_index(
        "ix_telegram_updates_created_at", "telegram_updates", ["created_at"]
    )
    _rls().enable_rls(op, "telegram_updates")
    op.add_column("conversations", _at("busy_until", null=True))
    op.add_column(
        "connections",
        sa.Column(
            "chat_enabled",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
    )
    op.add_column(
        "connections",
        sa.Column("reports", sa.String(8), server_default="all", nullable=False),
    )
    op.create_check_constraint(
        "reports", "connections", "reports IN ('all', 'problems', 'none')"
    )


def downgrade() -> None:
    op.drop_constraint("reports", "connections", type_="check")
    op.drop_column("connections", "reports")
    op.drop_column("connections", "chat_enabled")
    op.drop_column("conversations", "busy_until")
    for table in ("telegram_updates", "flow_plans"):
        _rls().disable_rls(op, table)
        op.drop_table(table)
