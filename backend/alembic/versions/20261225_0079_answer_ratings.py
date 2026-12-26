"""answer_ratings: what a person thought of a chat answer (ADR 0086). Row-level security (0055).

Revision ID: 0079
Revises: 0078
"""

import importlib.util
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa

from alembic import op

revision = "0079"
down_revision = "0078"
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


def upgrade() -> None:
    op.create_table(
        "answer_ratings",
        sa.Column("id", sa.Uuid(), primary_key=True),
        _ref("org_id", "organizations.id"),
        _ref("user_id", "users.id"),
        _ref("conversation_id", "conversations.id"),
        _ref("message_id", "messages.id", gone="SET NULL", null=True),
        sa.Column("rating", sa.SmallInteger(), nullable=False),
        sa.Column("reason", sa.String(16), nullable=True),
        sa.Column("note", sa.String(300), nullable=True),
        sa.Column("prompt_version", sa.String(64), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("message_id", "user_id"),
        sa.CheckConstraint("rating IN (-1, 1)", name="rating"),
        sa.CheckConstraint(
            "reason IN ('wrong', 'too_long', 'missed', 'bad_source', 'other')",
            name="reason",
        ),
    )
    op.create_index(
        "ix_answer_ratings_org_id_user_id_created_at",
        "answer_ratings",
        ["org_id", "user_id", "created_at"],
    )
    op.create_index(
        "ix_answer_ratings_conversation_id", "answer_ratings", ["conversation_id"]
    )
    op.create_index("ix_answer_ratings_created_at", "answer_ratings", ["created_at"])
    _rls().enable_rls(op, "answer_ratings")


def downgrade() -> None:
    _rls().disable_rls(op, "answer_ratings")
    op.drop_table("answer_ratings")
