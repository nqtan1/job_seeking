"""Library (ADR 0058): title, DOI and group on documents; page text with line boxes, collections,
links and tidy suggestions. Kinds `paper` and `web` join documents. Row-level security (ADR 0055).

Revision ID: 0058
Revises: 0057
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0058"
down_revision: str | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_KINDS = "kind IN ('cv', 'jd', 'letter_pdf', 'attachment', 'export', 'signature')"
_NEW_KINDS = "kind IN ('cv', 'jd', 'letter_pdf', 'attachment', 'export', 'signature', 'paper', 'web')"
_TABLES = (
    "document_pages",
    "collections",
    "collection_items",
    "doc_links",
    "tidy_suggestions",
)


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _doc(name: str = "document_id") -> sa.Column[Any]:
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey("documents.id", ondelete="CASCADE"),
        nullable=False,
    )


def _created() -> sa.Column[Any]:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        server_default=sa.text("now()"),
        nullable=False,
    )


def upgrade() -> None:
    op.drop_constraint(op.f("ck_documents_kind"), "documents", type_="check")
    op.create_check_constraint(op.f("ck_documents_kind"), "documents", _NEW_KINDS)
    op.add_column("documents", sa.Column("title", sa.String(300)))
    op.add_column("documents", sa.Column("doi", sa.String(200)))
    op.add_column("documents", sa.Column("group_name", sa.String(64)))

    op.create_table(
        "document_pages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("n", sa.Integer(), nullable=False),
        sa.Column("width", sa.Float(), nullable=False),
        sa.Column("height", sa.Float(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("boxes", JSONB(), nullable=False),
        sa.UniqueConstraint("org_id", "sha256", "n"),
    )
    op.create_table(
        "collections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(80), nullable=False),
        _created(),
        sa.UniqueConstraint("org_id", "name"),
    )
    op.create_table(
        "collection_items",
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _doc(),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint(
            "collection_id", "document_id", name="pk_collection_items"
        ),
    )
    op.create_index("ix_collection_items_org_id", "collection_items", ["org_id"])
    op.create_table(
        "doc_links",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _doc(),
        sa.Column("url", sa.String(2000), nullable=False),
        _created(),
        sa.UniqueConstraint("document_id", "url"),
    )
    op.create_index("ix_doc_links_org_id", "doc_links", ["org_id"])
    op.create_table(
        "tidy_suggestions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _doc("doc_id"),
        _doc("other_doc_id"),
        sa.Column("reason", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), server_default="open", nullable=False),
        _created(),
        sa.UniqueConstraint("org_id", "doc_id", "other_doc_id"),
        sa.CheckConstraint("doc_id < other_doc_id", name="order"),
        sa.CheckConstraint("reason IN ('same_title', 'same_doi')", name="reason"),
        sa.CheckConstraint("status IN ('open', 'dismissed')", name="status"),
    )
    _rls().enable_rls(op, "document_pages")
    _rls().enable_rls(op, "collections")
    _rls().enable_rls(op, "collection_items")
    _rls().enable_rls(op, "doc_links")
    _rls().enable_rls(op, "tidy_suggestions")


def downgrade() -> None:
    for table in reversed(_TABLES):
        _rls().disable_rls(op, table)
        op.drop_table(table)
    # Library files cannot stay under the old kind list (their objects are left for the sweep).
    op.execute("DELETE FROM documents WHERE kind IN ('paper', 'web')")
    op.drop_column("documents", "group_name")
    op.drop_column("documents", "doi")
    op.drop_column("documents", "title")
    op.drop_constraint(op.f("ck_documents_kind"), "documents", type_="check")
    op.create_check_constraint(op.f("ck_documents_kind"), "documents", _OLD_KINDS)
