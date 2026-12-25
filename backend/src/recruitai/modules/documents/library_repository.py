"""All SQL of the library (ADR 0058). Row-level security (ADR 0055): every function binds the org
first; every query also filters ``org_id``."""

from collections.abc import Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.documents.knowledge_repository import STATE
from recruitai.modules.documents.models import (
    DocLink,
    Document,
    DocumentPage,
    SearchState,
)

LIBRARY_KINDS = ("paper", "web")
MAX_LIMIT = 50


# --- items -----------------------------------------------------------------------------------


async def list_items(
    db: AsyncSession,
    *,
    org_id: UUID,
    group: str | None,
    kind: str | None,
    state: SearchState | None = None,
    q: str | None,
    after: tuple[datetime, UUID] | None,
    limit: int,
) -> list[Document]:
    """Newest first; ``after`` is the (created_at, id) of the last row of the previous page."""
    await bind_org(db, org_id)
    stmt = select(Document).where(
        Document.org_id == org_id, Document.kind.in_(LIBRARY_KINDS)
    )
    if group is not None:
        stmt = stmt.where(Document.group_name == group)
    if kind is not None:
        stmt = stmt.where(Document.kind == kind)
    if state is not None:
        stmt = stmt.where(Document.kind == "paper", STATE == state)
    if q:
        needle = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(Document.title.ilike(f"%{needle}%", escape="\\"))
    if after is not None:
        at, last_id = after
        stmt = stmt.where(
            or_(
                Document.created_at < at,
                and_(Document.created_at == at, Document.id < last_id),
            )
        )
    rows = await db.execute(
        stmt.order_by(Document.created_at.desc(), Document.id.desc()).limit(limit)
    )
    return list(rows.scalars())


async def names(
    db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID]
) -> dict[UUID, tuple[str | None, str]]:
    """(title, kind) of each of the org's library items among ``ids`` (an unknown or foreign id is
    absent)."""
    await bind_org(db, org_id)
    rows = await db.execute(
        select(Document.id, Document.title, Document.kind).where(
            Document.org_id == org_id,
            Document.id.in_(ids),
            Document.kind.in_(LIBRARY_KINDS),
        )
    )
    return {i: (title, kind) for i, title, kind in rows}


async def get_item(db: AsyncSession, *, org_id: UUID, doc_id: UUID) -> Document | None:
    await bind_org(db, org_id)
    return (
        await db.execute(
            select(Document).where(
                Document.id == doc_id,
                Document.org_id == org_id,
                Document.kind.in_(LIBRARY_KINDS),
            )
        )
    ).scalar_one_or_none()


async def set_meta(
    db: AsyncSession, *, org_id: UUID, doc_id: UUID, values: dict[str, Any]
) -> None:
    """Set title / doi / group_name as given (the person's edit)."""
    await bind_org(db, org_id)
    if values:
        await db.execute(
            update(Document)
            .where(Document.id == doc_id, Document.org_id == org_id)
            .values(**values)
        )


async def fill_meta(
    db: AsyncSession, *, org_id: UUID, doc_id: UUID, title: str | None, doi: str | None
) -> None:
    """What the extraction found, written only where the person has not typed anything."""
    await bind_org(db, org_id)
    await db.execute(
        update(Document)
        .where(Document.id == doc_id, Document.org_id == org_id)
        .values(
            title=func.coalesce(Document.title, title),
            doi=func.coalesce(Document.doi, doi),
        )
    )


# --- pages -----------------------------------------------------------------------------------


async def pages_of(
    db: AsyncSession, *, org_id: UUID, sha256: str
) -> list[DocumentPage]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DocumentPage)
        .where(DocumentPage.org_id == org_id, DocumentPage.sha256 == sha256)
        .order_by(DocumentPage.n)
    )
    return list(rows.scalars())


async def page(
    db: AsyncSession, *, org_id: UUID, sha256: str, n: int
) -> DocumentPage | None:
    await bind_org(db, org_id)
    return await db.scalar(
        select(DocumentPage).where(
            DocumentPage.org_id == org_id,
            DocumentPage.sha256 == sha256,
            DocumentPage.n == n,
        )
    )


async def add_pages(
    db: AsyncSession, *, org_id: UUID, sha256: str, pages: list[dict[str, Any]]
) -> None:
    """Idempotent: a page already stored for this file hash is left alone."""
    await bind_org(db, org_id)
    if pages:
        await db.execute(
            insert(DocumentPage)
            .values([{**p, "org_id": org_id, "sha256": sha256} for p in pages])
            .on_conflict_do_nothing(index_elements=["org_id", "sha256", "n"])
        )


async def drop_unused_pages(db: AsyncSession, *, org_id: UUID, sha256: str) -> None:
    """After a document went: pages of a hash no document of the org has any more."""
    await bind_org(db, org_id)
    still_used = await db.scalar(
        select(func.count())
        .select_from(Document)
        .where(Document.org_id == org_id, Document.sha256 == sha256)
    )
    if not still_used:
        await db.execute(
            delete(DocumentPage).where(
                DocumentPage.org_id == org_id, DocumentPage.sha256 == sha256
            )
        )


# --- links -----------------------------------------------------------------------------------


async def add_link(db: AsyncSession, *, org_id: UUID, doc_id: UUID, url: str) -> None:
    await bind_org(db, org_id)
    await db.execute(
        insert(DocLink)
        .values(org_id=org_id, document_id=doc_id, url=url)
        .on_conflict_do_nothing(index_elements=["document_id", "url"])
    )


async def links_of(db: AsyncSession, *, org_id: UUID, doc_id: UUID) -> list[str]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DocLink.url)
        .where(DocLink.org_id == org_id, DocLink.document_id == doc_id)
        .order_by(DocLink.created_at, DocLink.id)
    )
    return list(rows.scalars())


# --- privacy export --------------------------------------------------------------------------


async def export_rows(db: AsyncSession, *, org_id: UUID, model: type[Any]) -> list[Any]:
    await bind_org(db, org_id)
    rows = await db.execute(select(model).where(model.org_id == org_id))
    return list(rows.scalars())


async def added_between(
    db: AsyncSession, *, org_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, str | None, datetime]]:
    """(id, title, at) of the library items added in [start, end)."""
    await bind_org(db, org_id)
    rows = await db.execute(
        select(Document.id, Document.title, Document.created_at).where(
            Document.org_id == org_id,
            Document.kind.in_(LIBRARY_KINDS),
            Document.created_at >= start,
            Document.created_at < end,
        )
    )
    return [(i, t, a) for i, t, a in rows]
