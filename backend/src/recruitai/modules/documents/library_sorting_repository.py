"""SQL of how the library is sorted (ADR 0058): collections and tidy suggestions. Row-level
security (ADR 0055): every function binds the org first; every query also filters ``org_id``."""

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import and_, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org, rows_affected
from recruitai.modules.documents.library_repository import (
    LIBRARY_KINDS,
    add_link,
    links_of,
)
from recruitai.modules.documents.models import (
    Collection,
    CollectionItem,
    Document,
    TidySuggestion,
)


def _title_key() -> Any:
    """Title without case, spaces and punctuation: 'Deep  Learning!' == 'deep learning'."""
    return func.lower(func.regexp_replace(Document.title, "[^[:alnum:]]+", "", "g"))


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
) -> list[tuple[Collection, int, int, int]]:
    """Each collection with its number of items, of papers, and of papers agents may read."""
    await bind_org(db, org_id)
    papers = func.count(Document.id).filter(Document.kind == "paper")
    rows = await db.execute(
        select(
            Collection,
            func.count(CollectionItem.document_id),
            papers,
            func.count(Document.id).filter(
                Document.kind == "paper", Document.for_agents
            ),
        )
        .outerjoin(CollectionItem, CollectionItem.collection_id == Collection.id)
        .outerjoin(
            Document,
            and_(Document.id == CollectionItem.document_id, Document.org_id == org_id),
        )
        .where(Collection.org_id == org_id)
        .group_by(Collection.id)
        .order_by(Collection.name)
    )
    return [(c, n, p, on) for c, n, p, on in rows.all()]


async def names(
    db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID]
) -> dict[UUID, str]:
    """Name of each of the org's collections among ``ids``."""
    await bind_org(db, org_id)
    rows = await db.execute(
        select(Collection.id, Collection.name).where(
            Collection.org_id == org_id, Collection.id.in_(ids)
        )
    )
    return {i: name for i, name in rows}


async def members(db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID]) -> list[UUID]:
    """What the org's collections among ``ids`` hold now."""
    await bind_org(db, org_id)
    rows = await db.scalars(
        select(CollectionItem.document_id)
        .where(CollectionItem.org_id == org_id, CollectionItem.collection_id.in_(ids))
        .distinct()
    )
    return list(rows)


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
