"""Evidence and claims (Daybook B7): `evidence`, `claims`, each owned by one flow run or one session
step and deleted with it. Row-level security (ADR 0055).

Revision ID: 0061
Revises: 0060
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0061"
down_revision: str | None = "0059"  # lead: repoint to "0060" at merge
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("evidence", "claims")
_ONE_OWNER = "num_nonnulls(run_id, step_id) = 1"


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _common() -> list[Any]:
    return [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "run_id", sa.Uuid(), sa.ForeignKey("flow_runs.id", ondelete="CASCADE")
        ),
        sa.Column(
            "step_id", sa.Uuid(), sa.ForeignKey("session_steps.id", ondelete="CASCADE")
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(_ONE_OWNER, name="owner"),
    ]


def _indexes(table: str, *columns: str) -> None:
    for column in ("org_id", "run_id", "step_id", *columns):
        op.create_index(f"ix_{table}_{column}", table, [column])


def upgrade() -> None:
    op.create_table(
        "evidence",
        *_common(),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("url", sa.String(2000)),
        sa.Column("title", sa.String(300)),
        sa.Column("source_text", sa.Text()),
        sa.Column(
            "document_id", sa.Uuid(), sa.ForeignKey("documents.id", ondelete="CASCADE")
        ),
        sa.Column("quote", sa.Text(), nullable=False),
        sa.Column("location", JSONB()),
        sa.CheckConstraint(
            "(kind = 'web' AND url IS NOT NULL AND source_text IS NOT NULL)"
            " OR (kind = 'library' AND document_id IS NOT NULL AND location IS NOT NULL)",
            name="source",
        ),
    )
    _indexes("evidence", "document_id")
    op.create_table(
        "claims",
        *_common(),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("verified", sa.Boolean(), nullable=False),
        sa.Column(
            "evidence_ids", sa.ARRAY(sa.Uuid()), server_default="{}", nullable=False
        ),
    )
    _indexes("claims")
    for table in _TABLES:
        _rls().enable_rls(op, table)


def downgrade() -> None:
    for table in reversed(_TABLES):
        _rls().disable_rls(op, table)
        op.drop_table(table)
