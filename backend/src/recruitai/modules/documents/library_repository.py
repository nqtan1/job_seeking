"""All SQL of the library (ADR 0058). Row-level security (ADR 0055): every function binds the org
first; every query also filters ``org_id``."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org, rows_affected
from recruitai.modules.documents.models import (
    Collection,
    CollectionItem,
    DocLink,
    Document,
    DocumentPage,
    TidySuggestion,
)

LIBRARY_KINDS = ("paper", "web")
MAX_LIMIT = 50


def _title_key() -> Any:
    """Title without case, spaces and punctuation: 'Deep  Learning!' == 'deep learning'."""
    return func.lower(func.regexp_replace(Document.title, "[^[:alnum:]]+", "", "g"))


# --- items -----------------------------------------------------------------------------------


async def list_items(
    db: AsyncSession,
    *,
    org_id: UUID,
    group: str | None,
    kind: str | None,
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


# --- collections -----------------------------------------------------------------------------


async def create_collection(
    db: AsyncSession, *, org_id: UUID, name: str
) -> UUID | None:
    """The new id, or None when the org already has a collection of that name."""
    await bind_org(db, org_id)
    return await db.scalar(
        insert(Collection)
        .values(org_id=org_id, name=name)
        .on_conflict_do_nothing(index_elements=["org_id", "name"])
        .returning(Collection.id)
    )


async def collection_exists(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID
) -> bool:
    await bind_org(db, org_id)
    return bool(
        await db.scalar(
            select(Collection.id).where(
                Collection.id == collection_id, Collection.org_id == org_id
            )
        )
    )


async def list_collections(
    db: AsyncSession, *, org_id: UUID
) -> list[tuple[Collection, int]]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(Collection, func.count(CollectionItem.document_id))
        .outerjoin(CollectionItem, CollectionItem.collection_id == Collection.id)
        .where(Collection.org_id == org_id)
        .group_by(Collection.id)
        .order_by(Collection.name)
    )
    return [(c, n) for c, n in rows.all()]


async def delete_collection(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID
) -> bool:
    await bind_org(db, org_id)
    gone = await db.execute(
        delete(Collection).where(
            Collection.id == collection_id, Collection.org_id == org_id
        )
    )
    return rows_affected(gone) > 0


async def add_to_collection(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID, doc_id: UUID
) -> None:
    await bind_org(db, org_id)
    await db.execute(
        insert(CollectionItem)
        .values(org_id=org_id, collection_id=collection_id, document_id=doc_id)
        .on_conflict_do_nothing()
    )


async def remove_from_collection(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID, doc_id: UUID
) -> None:
    await bind_org(db, org_id)
    await db.execute(
        delete(CollectionItem).where(
            CollectionItem.org_id == org_id,
            CollectionItem.collection_id == collection_id,
            CollectionItem.document_id == doc_id,
        )
    )


async def collection_ids_of(
    db: AsyncSession, *, org_id: UUID, doc_id: UUID
) -> list[UUID]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(CollectionItem.collection_id).where(
            CollectionItem.org_id == org_id, CollectionItem.document_id == doc_id
        )
    )
    return list(rows.scalars())


# --- tidy suggestions ------------------------------------------------------------------------


async def suggest_merges(db: AsyncSession, *, org_id: UUID, doc: Document) -> int:
    """Open a suggestion for every other item with the same DOI or the same normalised title.
    A pair already suggested (even dismissed) is not suggested again. Returns how many are new."""
    await bind_org(db, org_id)
    same_doi = Document.doi == doc.doi if doc.doi else None
    same_title = (
        and_(Document.title.is_not(None), _title_key() == _normalise(doc.title))
        if doc.title and _normalise(doc.title)
        else None
    )
    found: dict[UUID, str] = {}
    for reason, rule in (("same_title", same_title), ("same_doi", same_doi)):
        if rule is None:
            continue
        rows = await db.execute(
            select(Document.id).where(
                Document.org_id == org_id,
                Document.kind.in_(LIBRARY_KINDS),
                Document.id != doc.id,
                rule,
            )
        )
        for other in rows.scalars():
            found[other] = (
                reason  # a DOI match is the stronger reason: it is written last
            )
    new = 0
    for other, reason in found.items():
        first, second = sorted((doc.id, other))
        added = await db.execute(
            insert(TidySuggestion)
            .values(org_id=org_id, doc_id=first, other_doc_id=second, reason=reason)
            .on_conflict_do_nothing(index_elements=["org_id", "doc_id", "other_doc_id"])
        )
        new += rows_affected(added)
    return new


def _normalise(title: str | None) -> str:
    return "".join(ch for ch in (title or "").casefold() if ch.isalnum())


async def open_suggestions(db: AsyncSession, *, org_id: UUID) -> list[TidySuggestion]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(TidySuggestion)
        .where(TidySuggestion.org_id == org_id, TidySuggestion.status == "open")
        .order_by(TidySuggestion.created_at, TidySuggestion.id)
    )
    return list(rows.scalars())


async def get_suggestion(
    db: AsyncSession, *, org_id: UUID, suggestion_id: UUID
) -> TidySuggestion | None:
    await bind_org(db, org_id)
    return (
        await db.execute(
            select(TidySuggestion).where(
                TidySuggestion.id == suggestion_id,
                TidySuggestion.org_id == org_id,
                TidySuggestion.status == "open",
            )
        )
    ).scalar_one_or_none()


async def claim_suggestion(
    db: AsyncSession, *, org_id: UUID, suggestion_id: UUID
) -> tuple[UUID, UUID] | None:
    """Take an open suggestion (it is deleted): only one caller gets the pair."""
    await bind_org(db, org_id)
    row = (
        await db.execute(
            delete(TidySuggestion)
            .where(
                TidySuggestion.id == suggestion_id,
                TidySuggestion.org_id == org_id,
                TidySuggestion.status == "open",
            )
            .returning(TidySuggestion.doc_id, TidySuggestion.other_doc_id)
        )
    ).one_or_none()
    return (row.doc_id, row.other_doc_id) if row else None


async def dismiss_suggestion(
    db: AsyncSession, *, org_id: UUID, suggestion_id: UUID
) -> None:
    await bind_org(db, org_id)
    await db.execute(
        update(TidySuggestion)
        .where(TidySuggestion.id == suggestion_id, TidySuggestion.org_id == org_id)
        .values(status="dismissed")
    )


async def move_relations(
    db: AsyncSession, *, org_id: UUID, from_id: UUID, to_id: UUID
) -> None:
    """The collections and links of ``from_id`` now belong to ``to_id`` (what both had stays)."""
    await bind_org(db, org_id)
    collections = await db.execute(
        select(CollectionItem.collection_id).where(
            CollectionItem.org_id == org_id, CollectionItem.document_id == from_id
        )
    )
    for collection_id in collections.scalars():
        await add_to_collection(
            db, org_id=org_id, collection_id=collection_id, doc_id=to_id
        )
    for url in await links_of(db, org_id=org_id, doc_id=from_id):
        await add_link(db, org_id=org_id, doc_id=to_id, url=url)


# --- privacy export --------------------------------------------------------------------------


async def export_rows(db: AsyncSession, *, org_id: UUID, model: type[Any]) -> list[Any]:
    await bind_org(db, org_id)
    rows = await db.execute(select(model).where(model.org_id == org_id))
    return list(rows.scalars())
