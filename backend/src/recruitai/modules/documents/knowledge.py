"""The knowledge index of the library (ADR 0058): a paper's pages cut into ~500-word chunks, each text
embedded once per model (identical text reuses its vector), searched by cosine distance inside one
org. An index is (embedding model, chunker version); a new one is built beside the old, which serves
until every item is on the new one, then the old goes (blue/green). No FastAPI imports."""

import hashlib
import re
from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.config import get_settings
from recruitai.core.tasks import enqueue
from recruitai.modules.documents import knowledge_repository as repo

CHUNKER_VERSION = 1  # bump on any change to ``chunk_pages``: the org's index is rebuilt
CHUNK_WORDS = 500
OVERLAP_WORDS = 60
# a chunk may end early, at a paragraph or page break past this many words
MIN_WORDS = 400
MAX_CHARS = 8000  # 500 "words" of a hostile PDF can be one huge run of characters
FEATURE = "knowledge_embed"  # the ``ai_calls`` feature of every embedding
INDEX_TASK = "documents:index_document"  # registered by the worker
MAX_K = 10
_PARAGRAPH = re.compile(r"\n\s*\n")


@dataclass(frozen=True)
class Hit:
    document_id: UUID
    title: str | None
    page: int
    text: str


def target() -> repo.Key:
    """The index new work is built on."""
    return get_settings().embed_model, CHUNKER_VERSION


def chunk_pages(pages: list[tuple[int, str]]) -> list[tuple[int, str]]:
    """(start page, text) chunks of ~``CHUNK_WORDS`` words over (page number, page text), each
    starting ``OVERLAP_WORDS`` before the previous one ended; cut at a paragraph or page break when
    one falls in the last fifth."""
    words: list[tuple[str, int]] = []
    breaks: list[int] = []
    for n, text in pages:
        for paragraph in _PARAGRAPH.split(text):
            words += [(w, n) for w in paragraph.split()]
            breaks.append(len(words))
    out: list[tuple[int, str]] = []
    start = 0
    while start < len(words):
        end = min(start + CHUNK_WORDS, len(words))
        if end < len(words):
            end = max((b for b in breaks if start + MIN_WORDS <= b <= end), default=end)
        out.append(
            (words[start][1], " ".join(w for w, _ in words[start:end])[:MAX_CHARS])
        )
        if end == len(words):
            break
        start = end - OVERLAP_WORDS
    return out


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


async def queue_index(db: AsyncSession, *, org_id: UUID, document_id: UUID) -> None:
    """In the caller's transaction. One org's indexing runs one job at a time (no text embedded twice
    by two jobs racing)."""
    await enqueue(
        db,
        task=INDEX_TASK,
        org_id=org_id,
        kind="documents.index_document",
        about=str(document_id),
        task_kwargs={"org_id": str(org_id), "document_id": str(document_id)},
        lock=f"knowledge:{org_id}",
    )


async def queue_rebuild(db: AsyncSession, *, org_id: UUID) -> bool:
    """Queue the first item left on an old index; its job queues the next. False: none is."""
    stale = await repo.stale_item(db, org_id=org_id, key=target())
    if stale is None:
        return False
    await queue_index(db, org_id=org_id, document_id=stale)
    await db.commit()
    return True


async def uploader(db: AsyncSession, *, org_id: UUID, document_id: UUID) -> UUID | None:
    """Whose AI quota pays for indexing the paper (None: gone, switched off, or its
    uploader was deleted)."""
    document = await repo.paper(db, org_id=org_id, doc_id=document_id)
    return document.uploaded_by if document else None


async def index_document(
    db: AsyncSession, llm: LLMGateway, *, org_id: UUID, document_id: UUID
) -> None:
    """Safe to run twice: an item already on the target index is skipped, and a text already
    embedded under the model reuses that vector (no model call). Then the next item still on an old
    index is queued, or, when none is left, the old indexes go and a paper whose own job failed is
    queued. Only a newly indexed item queues that one: each step leaves fewer, so it always ends."""
    key = target()
    added = False
    document = await repo.paper(db, org_id=org_id, doc_id=document_id)
    if not await repo.is_indexed(db, org_id=org_id, doc_id=document_id, key=key):
        pages = (
            await repo.page_texts(db, org_id=org_id, sha256=document.sha256)
            if document
            else []
        )
        pieces = [(page, text, _hash(text)) for page, text in chunk_pages(pages)]
        if not pieces:  # gone, switched off or no text: never left waiting in a rebuild
            await repo.drop_items(db, org_id=org_id, ids=[document_id])
        else:
            known = await repo.vectors_by_hash(
                db, org_id=org_id, model=key[0], hashes={h for _, _, h in pieces}
            )
            missing = {h: text for _, text, h in pieces if h not in known}
            await db.commit()  # nothing held open across the model call
            if missing:
                vectors = await llm.embed(list(missing.values()), feature=FEATURE)
                known.update(zip(missing, vectors, strict=True))
            chunks = [
                {
                    "n": n,
                    "page": page,
                    "text": text,
                    "chunk_hash": h,
                    "embedding": known[h],
                }
                for n, (page, text, h) in enumerate(pieces)
            ]
            # deleted or switched off while the model worked: it stays out
            if await repo.paper(db, org_id=org_id, doc_id=document_id, lock=True):
                await repo.add_index(
                    db, org_id=org_id, doc_id=document_id, key=key, chunks=chunks
                )
                added = True
    stale = await repo.stale_item(db, org_id=org_id, key=key)
    if stale is not None:
        await queue_index(db, org_id=org_id, document_id=stale)
    else:
        await repo.drop_other_keys(db, org_id=org_id, key=key)
        missing_doc = await repo.missing_item(db, org_id=org_id) if added else None
        if missing_doc is not None:
            await queue_index(db, org_id=org_id, document_id=missing_doc)
    await db.commit()


async def count_unsearchable(
    db: AsyncSession, *, org_id: UUID, document_ids: Sequence[UUID] | None = None
) -> tuple[int, int]:
    """Papers of the library (only ``document_ids`` when given) that ``search`` cannot see: (not yet
    or without text, switched off by the person)."""
    states = await repo.search_states(db, org_id=org_id, ids=document_ids)
    off = sum(s == "off" for s in states.values())
    return sum(s != "ready" for s in states.values()) - off, off


async def search(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    query: str,
    k: int,
    document_ids: Sequence[UUID] | None = None,
) -> list[Hit]:
    """The ``k`` chunks of the org's library (only ``document_ids`` when given) closest to
    ``query``, on the index that serves now (the old one while a rebuild runs). One model call;
    none when nothing is indexed."""
    keys = await repo.keys(db, org_id=org_id)
    if not keys:
        return []
    key = next((other for other in keys if other != target()), keys[0])
    await db.commit()  # nothing held open across the model call
    [vector] = await llm.embed([query], feature=FEATURE, model=key[0])
    rows = await repo.nearest(
        db, org_id=org_id, key=key, vector=vector, k=max(1, min(k, MAX_K)),
        document_ids=document_ids,
    )  # fmt: skip
    return [Hit(*row) for row in rows]
