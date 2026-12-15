"""Authority (ADR 0054): ``agents.level`` (A0-A4, default 3 = acts with the person's OK),
``organizations.agents_paused_at`` (pause all agents), ``permissions`` (standing permissions of
level-4 agents) and ``authority_events`` (one row per decision of the gate, ids and codes only).

Revision ID: 0054
Revises: 0053
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0054"
down_revision: str | None = "0053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _created_at() -> sa.Column[object]:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        server_default=sa.text("now()"),
        nullable=False,
    )


def upgrade() -> None:
    op.add_column(
        "agents",
        sa.Column("level", sa.SmallInteger(), server_default="3", nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_agents_level"), "agents", "level BETWEEN 0 AND 4"
    )
    op.add_column(
        "organizations",
        sa.Column("agents_paused_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "permissions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("agent_id", sa.Uuid(), nullable=True),
        sa.Column("tool_id", sa.String(64), nullable=False),
        sa.Column("target", sa.String(), nullable=True),
        sa.Column("daily_cap", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        _created_at(),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("daily_cap >= 1", name=op.f("ck_permissions_daily_cap")),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_permissions_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_permissions_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["agent_id"],
            ["agents.id"],
            name=op.f("fk_permissions_agent_id_agents"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_permissions")),
    )
    op.create_index("ix_permissions_org_id", "permissions", ["org_id"])
    op.create_table(
        "authority_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column(
            "at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("actor_via", sa.String(16), nullable=False),
        sa.Column("agent_id", sa.Uuid(), nullable=True),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("tool_id", sa.String(64), nullable=False),
        sa.Column("outcome", sa.String(8), nullable=False),
        sa.Column("reason", sa.String(24), nullable=False),
        sa.Column("permission_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_authority_events_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_authority_events")),
    )
    op.create_index(
        "ix_authority_events_org_id_at", "authority_events", ["org_id", "at"]
    )
    op.create_index(
        "ix_authority_events_permission_id_at",
        "authority_events",
        ["permission_id", "at"],
    )


def downgrade() -> None:
    op.drop_table("authority_events")
    op.drop_table("permissions")
    op.drop_column("organizations", "agents_paused_at")
    op.drop_column("agents", "level")
