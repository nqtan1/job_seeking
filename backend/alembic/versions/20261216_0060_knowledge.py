"""Knowledge index of the library (ADR 0058): ``chunks`` (text + pgvector embedding) and
``knowledge_sources`` (an item fully indexed under one model + chunker version). Row-level security
(ADR 0055). The ``vector`` extension is created here (by the migrate role) and left in place on
downgrade: other objects may use it.

Revision ID: 0060
Revises: 0059
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType
from typing import Any

import sqlalchemy as sa
from pgvector.sqlalchemy import Vector

from alembic import op

revision: str = "0060"
down_revision: str | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("knowledge_sources", "chunks")


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _common() -> list[sa.Column[Any]]:
    return [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("embed_model", sa.String(80), nullable=False),
        sa.Column("chunker_version", sa.SmallInteger(), nullable=False),
    ]


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table(
        "knowledge_sources",
        *_common(),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("document_id", "embed_model", "chunker_version"),
    )
    op.create_index("ix_knowledge_sources_org_id", "knowledge_sources", ["org_id"])
    op.create_table(
        "chunks",
        *_common(),
        sa.Column("n", sa.Integer(), nullable=False),
        sa.Column("page", sa.Integer(), nullable=False),
        sa.Column("chunk_hash", sa.String(64), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("embedding", Vector(768), nullable=False),
        sa.UniqueConstraint("document_id", "embed_model", "chunker_version", "n"),
    )
    op.create_index(
        "ix_chunks_org_id_index", "chunks", ["org_id", "embed_model", "chunker_version"]
    )
    op.create_index("ix_chunks_org_id_chunk_hash", "chunks", ["org_id", "chunk_hash"])
    for table in _TABLES:
        _rls().enable_rls(op, table)


def downgrade() -> None:
    for table in reversed(_TABLES):
        _rls().disable_rls(op, table)
        op.drop_table(table)
