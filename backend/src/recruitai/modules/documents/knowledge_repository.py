"""All SQL of the knowledge index (ADR 0058). Row-level security (ADR 0055): every function binds the
org first; every query also filters ``org_id``. An index = (embedding model, chunker version)."""

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import (
    String,
    and_,
    case,
    cast,
    delete,
    exists,
    func,
    select,
    tuple_,
    update,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.core.export import rows_as_dicts
from recruitai.core.tasks import TaskRun
from recruitai.modules.documents.models import (
    Chunk,
    CollectionItem,
    Document,
    DocumentPage,
    KnowledgeSource,
    SearchState,
)

Key = tuple[str, int]  # (embed_model, chunker_version)
INDEX_KINDS = ("documents.extract_pages", "documents.index_document")

# of the ``Document`` in the outer query
_INDEXED = exists().where(
    KnowledgeSource.org_id == Document.org_id,
    KnowledgeSource.document_id == Document.id,
)
_PAGES = exists().where(
    DocumentPage.org_id == Document.org_id, DocumentPage.sha256 == Document.sha256
)
_TEXT = _PAGES.where(DocumentPage.text.regexp_match(r"\S"))
_QUEUED = exists().where(
    TaskRun.org_id == Document.org_id,
    TaskRun.result_ref == cast(Document.id, String),
    TaskRun.kind.in_(INDEX_KINDS),
    TaskRun.status == "queued",
)
# Where a paper stands for the agents: ``off`` = the person switched it off; ``no_text`` = its pages
# were read and hold none (a scan); ``pending`` = a job is on it; ``failed`` = none is, and it is on
# no index.
STATE = case(
    (~Document.for_agents, "off"),
    (_INDEXED, "ready"),
    (and_(_PAGES, ~_TEXT), "no_text"),
    (_QUEUED, "pending"),
    else_="failed",
)


async def paper(
    db: AsyncSession, *, org_id: UUID, doc_id: UUID, lock: bool = False
) -> Document | None:
    """A paper to index. None: gone, or switched off by the person (ADR 0080). ``lock``: neither can
    happen before the caller's transaction ends."""
    await bind_org(db, org_id)
    query = select(Document).where(
        Document.id == doc_id,
        Document.org_id == org_id,
        Document.kind == "paper",
        Document.for_agents,
    )
    if lock:
        query = query.with_for_update(read=True)
    return (await db.execute(query)).scalar_one_or_none()


async def set_for_agents(
    db: AsyncSession,
    *,
    org_id: UUID,
    on: bool,
    ids: Sequence[UUID] | None,
    collection_id: UUID | None,
) -> list[UUID]:
    """Switch these papers, or those of a collection; returns the ones that changed."""
    await bind_org(db, org_id)
    query = update(Document).where(
        Document.org_id == org_id,
        Document.kind == "paper",
        Document.for_agents.is_not(on),
    )
    if ids is not None:
        query = query.where(Document.id.in_(ids))
    if collection_id is not None:
        query = query.where(
            Document.id.in_(
                select(CollectionItem.document_id).where(
                    CollectionItem.org_id == org_id,
                    CollectionItem.collection_id == collection_id,
                )
            )
        )
    changed = await db.scalars(
        query.values(for_agents=on)
        .returning(Document.id)
        .execution_options(synchronize_session=False)
    )
    return list(changed)


async def readable_papers(
    db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID] | None = None
) -> list[tuple[UUID, str, UUID | None]]:
    """(id, file hash, uploader) of the papers that have text (among ``ids``) and are not switched off,
    oldest first."""
    await bind_org(db, org_id)
    query = (
        select(Document.id, Document.sha256, Document.uploaded_by)
        .where(
            Document.org_id == org_id,
            Document.kind == "paper",
            Document.for_agents,
            _TEXT,
        )
        .order_by(Document.created_at, Document.id)
    )
    if ids is not None:
        query = query.where(Document.id.in_(ids))
    return [(i, sha, user) for i, sha, user in await db.execute(query)]


async def page_texts(
    db: AsyncSession, *, org_id: UUID, sha256: str
) -> list[tuple[int, str]]:
    await bind_org(db, org_id)
    rows = await db.execute(
        select(DocumentPage.n, DocumentPage.text)
        .where(DocumentPage.org_id == org_id, DocumentPage.sha256 == sha256)
        .order_by(DocumentPage.n)
    )
    return [(n, text) for n, text in rows]


async def is_indexed(db: AsyncSession, *, org_id: UUID, doc_id: UUID, key: Key) -> bool:
    await bind_org(db, org_id)
    found = await db.scalar(
        select(KnowledgeSource.id).where(
            KnowledgeSource.org_id == org_id,
            KnowledgeSource.document_id == doc_id,
            KnowledgeSource.embed_model == key[0],
            KnowledgeSource.chunker_version == key[1],
        )
    )
    return found is not None


async def vectors_by_hash(
    db: AsyncSession, *, org_id: UUID, model: str, hashes: set[str]
) -> dict[str, list[float]]:
    """Vectors this org already has for these texts under ``model`` (any chunker version)."""
    await bind_org(db, org_id)
    if not hashes:
        return {}
    rows = await db.execute(
        select(Chunk.chunk_hash, Chunk.embedding).where(
            Chunk.org_id == org_id,
            Chunk.embed_model == model,
            Chunk.chunk_hash.in_(hashes),
        )
    )
    return {h: list(v) for h, v in rows}


async def add_index(
    db: AsyncSession,
    *,
    org_id: UUID,
    doc_id: UUID,
    key: Key,
    chunks: Sequence[dict[str, Any]],
) -> None:
    """The item's chunks and its source row together; a second run inserts nothing."""
    await bind_org(db, org_id)
    model, version = key
    same = {"org_id": org_id, "document_id": doc_id, "embed_model": model}
    await db.execute(
        insert(Chunk)
        .values([{**same, "chunker_version": version, **c} for c in chunks])
        .on_conflict_do_nothing(
            index_elements=["document_id", "embed_model", "chunker_version", "n"]
        )
    )
    await db.execute(
        insert(KnowledgeSource)
        .values(**same, chunker_version=version)
        .on_conflict_do_nothing(
            index_elements=["document_id", "embed_model", "chunker_version"]
        )
    )


async def drop_items(db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID]) -> None:
    """Out of every index: items with no text left (so a rebuild does not wait for them) or switched
    off."""
    await bind_org(db, org_id)
    for model in (Chunk, KnowledgeSource):
        await db.execute(
            delete(model).where(model.org_id == org_id, model.document_id.in_(ids))
        )


async def keys(db: AsyncSession, *, org_id: UUID) -> list[Key]:
    """The org's indexes, newest first."""
    await bind_org(db, org_id)
    rows = await db.execute(
        select(KnowledgeSource.embed_model, KnowledgeSource.chunker_version)
        .where(KnowledgeSource.org_id == org_id)
        .group_by(KnowledgeSource.embed_model, KnowledgeSource.chunker_version)
        .order_by(func.max(KnowledgeSource.created_at).desc())
    )
    return [(m, v) for m, v in rows]


async def stale_item(db: AsyncSession, *, org_id: UUID, key: Key) -> UUID | None:
    """An item indexed under another key but not under ``key``: the next one to rebuild."""
    await bind_org(db, org_id)
    on_key = select(KnowledgeSource.document_id).where(
        KnowledgeSource.org_id == org_id,
        KnowledgeSource.embed_model == key[0],
        KnowledgeSource.chunker_version == key[1],
    )
    return await db.scalar(
        select(KnowledgeSource.document_id)
        .where(
            KnowledgeSource.org_id == org_id,
            KnowledgeSource.document_id.not_in(on_key),
        )
        .order_by(KnowledgeSource.created_at)
        .limit(1)
    )


async def missing_item(db: AsyncSession, *, org_id: UUID) -> UUID | None:
    """The oldest paper with text that is on no index (its job failed). One whose uploader is gone
    is left out: nobody's AI quota can pay for it."""
    # ponytail: always the oldest, so one that keeps failing hides the others from the catch-up;
    # each can still be retried by hand. Count attempts if that is ever seen.
    await bind_org(db, org_id)
    return await db.scalar(
        select(Document.id)
        .where(
            Document.org_id == org_id,
            Document.kind == "paper",
            Document.uploaded_by.is_not(None),
            Document.for_agents,
            ~_INDEXED,
            _TEXT,
        )
        .order_by(Document.created_at, Document.id)
        .limit(1)
    )


async def search_states(
    db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID] | None = None
) -> dict[UUID, SearchState]:
    """The ``STATE`` of each of the org's papers (among ``ids`` when given)."""
    await bind_org(db, org_id)
    query = select(Document.id, STATE).where(
        Document.org_id == org_id, Document.kind == "paper"
    )
    if ids is not None:
        query = query.where(Document.id.in_(ids))
    return {i: state for i, state in await db.execute(query)}


async def index_errors(
    db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID]
) -> dict[UUID, str]:
    """The error code of the last job of each of these papers, for those whose job failed."""
    rows = await db.execute(
        select(TaskRun.result_ref, TaskRun.error_code)
        .where(
            TaskRun.org_id == org_id,
            TaskRun.result_ref.in_([str(i) for i in ids]),
            TaskRun.kind.in_(INDEX_KINDS),
        )
        .order_by(TaskRun.created_at, TaskRun.id)
    )
    last = {UUID(ref): code for ref, code in rows if ref}
    return {i: code for i, code in last.items() if code}


async def drop_other_keys(db: AsyncSession, *, org_id: UUID, key: Key) -> None:
    """The switch: every index of the org but ``key`` goes."""
    await bind_org(db, org_id)
    for model in (Chunk, KnowledgeSource):
        other = tuple_(model.embed_model, model.chunker_version) != tuple_(*key)
        await db.execute(delete(model).where(model.org_id == org_id, other))


async def nearest(
    db: AsyncSession,
    *,
    org_id: UUID,
    key: Key,
    vector: list[float],
    k: int,
    document_ids: Sequence[UUID] | None = None,
) -> list[tuple[UUID, str | None, int, str]]:
    """(item id, item title, page, text) of the ``k`` chunks closest to ``vector`` (cosine), only
    from ``document_ids`` when given."""
    await bind_org(db, org_id)
    query = (
        select(Chunk.document_id, Document.title, Chunk.page, Chunk.text)
        .join(
            Document,
            and_(Document.id == Chunk.document_id, Document.org_id == org_id),
        )
        .where(
            Chunk.org_id == org_id,
            Chunk.embed_model == key[0],
            Chunk.chunker_version == key[1],
        )
        .order_by(Chunk.embedding.cosine_distance(vector), Chunk.id)
        .limit(k)
    )
    if document_ids is not None:
        query = query.where(Chunk.document_id.in_(document_ids))
    rows = await db.execute(query)
    return [(d, t, p, x) for d, t, p, x in rows]


async def export(db: AsyncSession, *, org_id: UUID) -> dict[str, list[dict[str, Any]]]:
    """For the data export: the chunk texts and what is indexed, never the vectors."""
    await bind_org(db, org_id)
    chunks = await db.execute(
        select(Chunk.document_id, Chunk.embed_model, Chunk.n, Chunk.page, Chunk.text)
        .where(Chunk.org_id == org_id)
        .order_by(Chunk.document_id, Chunk.embed_model, Chunk.n)
    )
    sources = await db.execute(
        select(KnowledgeSource).where(KnowledgeSource.org_id == org_id)
    )
    return {
        "chunks": [
            {"document_id": str(d), "embed_model": m, "n": n, "page": p, "text": t}
            for d, m, n, p, t in chunks
        ],
        "knowledge_sources": rows_as_dicts(list(sources.scalars())),
    }
