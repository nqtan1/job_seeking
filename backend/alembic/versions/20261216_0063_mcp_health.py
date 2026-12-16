"""Connections v2 (Daybook B12): ``flow_effects.kind`` widens to a tool id (64), Google and MCP
join ``connections`` (with an ``expired`` state and
the chosen calendar), ``mcp_servers`` (a person's own MCP servers) and ``tool_checks`` (health per
org per tool, kept 7 days). Both new tables with row-level security (ADR 0055).

Revision ID: 0063
Revises: 0058
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0063"
down_revision: str | None = "0058"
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


def _checks(provider: str, status: str) -> None:
    for name, rule in (("provider", provider), ("status", status)):
        op.drop_constraint(op.f(f"ck_connections_{name}"), "connections", type_="check")
        op.create_check_constraint(op.f(f"ck_connections_{name}"), "connections", rule)


def upgrade() -> None:
    _checks(
        "provider IN ('telegram', 'google', 'mcp')",
        "status IN ('pending', 'active', 'expired')",
    )
    op.add_column("connections", sa.Column("calendar_id", sa.String(255)))
    # a cap row's kind is the tool id; an MCP tool id is up to 64 characters
    op.alter_column("flow_effects", "kind", type_=sa.String(64))
    org = sa.ForeignKey("organizations.id", ondelete="CASCADE")
    op.create_table(
        "mcp_servers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), org, nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("url", sa.String(500), nullable=False),
        sa.Column("tools", JSONB(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("org_id", "url", name="uq_mcp_servers_org_id_url"),
    )
    op.create_index("ix_mcp_servers_org_id", "mcp_servers", ["org_id"])
    op.create_table(
        "tool_checks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("tool_id", sa.String(64), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.String(24), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column(
            "at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.create_index("ix_tool_checks_org_id", "tool_checks", ["org_id"])
    op.create_index(
        "ix_tool_checks_org_id_tool_id_at", "tool_checks", ["org_id", "tool_id", "at"]
    )
    op.create_index("ix_tool_checks_at", "tool_checks", ["at"])
    _rls().enable_rls(op, "mcp_servers")
    _rls().enable_rls(op, "tool_checks")


def downgrade() -> None:
    _rls().disable_rls(op, "tool_checks")
    _rls().disable_rls(op, "mcp_servers")
    op.drop_table("tool_checks")
    op.drop_table("mcp_servers")
    op.execute("DELETE FROM connections WHERE provider IN ('google', 'mcp')")
    op.execute("DELETE FROM flow_effects WHERE length(kind) > 24")
    op.alter_column("flow_effects", "kind", type_=sa.String(24))
    op.drop_column("connections", "calendar_id")
    _checks("provider IN ('telegram')", "status IN ('pending', 'active')")
