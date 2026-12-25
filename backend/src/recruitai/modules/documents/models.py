"""``documents`` (ARCHITECTURE.md §4.3): one row per stored file; the bytes live in ``Storage``.
``storage_key`` is server-generated and unique, so two rows never share an object."""

import uuid
from datetime import datetime
from typing import Literal

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    PrimaryKeyConstraint,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.ai.gateway import EMBED_DIM
from recruitai.core.db import Base
from recruitai.core.ids import new_id

# where a paper stands for the agents (``knowledge_repository.STATE``)
SearchState = Literal["ready", "pending", "failed", "no_text", "off"]


class Document(Base):
    __tablename__ = "documents"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('cv', 'jd', 'letter_pdf', 'attachment', 'export', 'signature', 'paper', 'web')",
            name="kind",
        ),
        CheckConstraint("size >= 0", name="size"),
        CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name="sha256"),
        Index("ix_documents_org_id_created_at", "org_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    storage_key: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    mime: Mapped[str] = mapped_column(String, nullable=False)
    size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    # Library fields (ADR 0058), only set for the library kinds.
    title: Mapped[str | None] = mapped_column(String(300))
    doi: Mapped[str | None] = mapped_column(String(200))
    group_name: Mapped[str | None] = mapped_column(String(64))
    # The person's switch (ADR 0080): off = in no index, never embedded, agents do not find it.
    for_agents: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=true()
    )
    # NULL for system-generated files (rendered letter PDFs) and after the uploader is deleted.
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


def _org_fk() -> Mapped[uuid.UUID]:
    return mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )


def _doc_fk(name: str = "document_id") -> Mapped[uuid.UUID]:
    return mapped_column(
        name, ForeignKey("documents.id", ondelete="CASCADE"), nullable=False
    )


class DocumentPage(Base):
    """One page of a file, stored once per (org, file hash). ``boxes`` = text lines as fractions
    (0-1) of the page: ``[{x, y, w, h, text}]``. Row-level security (ADR 0055)."""

    __tablename__ = "document_pages"
    __table_args__ = (UniqueConstraint("org_id", "sha256", "n"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org_fk()
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    n: Mapped[int] = mapped_column(Integer, nullable=False)  # 1-based
    width: Mapped[float] = mapped_column(Float, nullable=False)
    height: Mapped[float] = mapped_column(Float, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    boxes: Mapped[list[dict[str, object]]] = mapped_column(JSONB, nullable=False)


class Collection(Base):
    __tablename__ = "collections"
    __table_args__ = (UniqueConstraint("org_id", "name"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org_fk()
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class CollectionItem(Base):
    __tablename__ = "collection_items"
    __table_args__ = (
        PrimaryKeyConstraint("collection_id", "document_id"),
        Index("ix_collection_items_org_id", "org_id"),
    )

    collection_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("collections.id", ondelete="CASCADE"), nullable=False
    )
    document_id: Mapped[uuid.UUID] = _doc_fk()
    org_id: Mapped[uuid.UUID] = _org_fk()


class DocLink(Base):
    """A web address an item came from. A merge keeps the links of both items."""

    __tablename__ = "doc_links"
    __table_args__ = (
        UniqueConstraint("document_id", "url"),
        Index("ix_doc_links_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org_fk()
    document_id: Mapped[uuid.UUID] = _doc_fk()
    url: Mapped[str] = mapped_column(String(2000), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class TidySuggestion(Base):
    """A "merge these two?" prompt. Rule-based: the same normalised title or the same DOI. ``doc_id`` sorts
    before ``other_doc_id`` so a pair exists once."""

    __tablename__ = "tidy_suggestions"
    __table_args__ = (
        UniqueConstraint("org_id", "doc_id", "other_doc_id"),
        CheckConstraint("doc_id < other_doc_id", name="order"),
        CheckConstraint("reason IN ('same_title', 'same_doi')", name="reason"),
        CheckConstraint("status IN ('open', 'dismissed')", name="status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org_fk()
    doc_id: Mapped[uuid.UUID] = _doc_fk("doc_id")
    other_doc_id: Mapped[uuid.UUID] = _doc_fk("other_doc_id")
    reason: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="open"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class KnowledgeSource(Base):
    """A library item fully indexed under one (embedding model, chunker version): written in the same
    transaction as its chunks, so present = searchable. Row-level security (ADR 0055)."""

    __tablename__ = "knowledge_sources"
    __table_args__ = (
        UniqueConstraint("document_id", "embed_model", "chunker_version"),
        Index("ix_knowledge_sources_org_id", "org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org_fk()
    document_id: Mapped[uuid.UUID] = _doc_fk()
    embed_model: Mapped[str] = mapped_column(String(80), nullable=False)
    chunker_version: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Chunk(Base):
    """About 500 words of an item's text with its vector. ``chunk_hash`` (sha256 of ``text``) lets an
    identical text reuse a vector of the same model instead of a new model call. Row-level security."""

    __tablename__ = "chunks"
    __table_args__ = (
        UniqueConstraint("document_id", "embed_model", "chunker_version", "n"),
        # ponytail: exact cosine scan of one org's index; add HNSW (with iterative scans, for the
        # org filter) once an org holds ~100k chunks
        Index("ix_chunks_org_id_index", "org_id", "embed_model", "chunker_version"),
        Index("ix_chunks_org_id_chunk_hash", "org_id", "chunk_hash"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = _org_fk()
    document_id: Mapped[uuid.UUID] = _doc_fk()
    embed_model: Mapped[str] = mapped_column(String(80), nullable=False)
    chunker_version: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    n: Mapped[int] = mapped_column(
        Integer, nullable=False
    )  # order in the item, 0-based
    page: Mapped[int] = mapped_column(
        Integer, nullable=False
    )  # where it starts, 1-based
    chunk_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list[float]] = mapped_column(Vector(EMBED_DIM), nullable=False)
