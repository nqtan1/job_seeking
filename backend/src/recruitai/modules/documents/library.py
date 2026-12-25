"""The library (ADR 0058): papers and saved web pages as items with pages, collections, links and
"merge?" suggestions. No FastAPI imports."""

import asyncio
import base64
import binascii
from collections import Counter
from collections.abc import Sequence
from datetime import datetime
from typing import Literal
from urllib.parse import urlparse
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.errors import (
    Conflict,
    NotFound,
    UpstreamUnavailable,
    ValidationFailed,
)
from recruitai.core.storage import Storage
from recruitai.modules.documents import knowledge, knowledge_repository, rag
from recruitai.modules.documents import library_repository as repo
from recruitai.modules.documents import library_sorting_repository as sorting
from recruitai.modules.documents import pages as page_tools
from recruitai.modules.documents.library_schemas import (
    CollectionOut,
    ForAgentsIn,
    ForAgentsOut,
    GraphOut,
    IndexOut,
    ItemDetailOut,
    ItemOut,
    ItemsOut,
    PageOut,
    ReaderOut,
    ScopeItem,
    TidyItemOut,
    TidyOut,
)
from recruitai.modules.documents.models import (
    Document,
    DocumentPage,
    SearchState,
    TidySuggestion,
)
from recruitai.modules.documents.service import (
    MAX_UPLOAD_BYTES,
    _store,
    queue_pages,
)

FILE_URL_TTL_S = 300
DEFAULT_LIMIT = 20
MAX_URL = 2000


class ScopeInvalid(ValidationFailed):
    code = "scope_invalid"
    default_detail = "Choose papers or collections from your library."


async def _items_out(
    db: AsyncSession, org_id: UUID, documents: list[Document]
) -> list[ItemOut]:
    states = await knowledge_repository.search_states(
        db, org_id=org_id, ids=[d.id for d in documents]
    )
    failed = [i for i, s in states.items() if s == "failed"]
    errors = (
        await knowledge_repository.index_errors(db, org_id=org_id, ids=failed)
        if failed
        else {}
    )
    return [_item_out(d, states.get(d.id), errors.get(d.id)) for d in documents]


def _item_out(
    d: Document, search_state: SearchState | None, search_error: str | None
) -> ItemOut:
    return ItemOut(
        search_state=search_state,
        search_error=search_error,
        id=d.id,
        kind=d.kind,
        title=d.title,
        doi=d.doi,
        group=d.group_name,
        mime=d.mime,
        size=d.size,
        created_at=d.created_at,
    )


def _encode(d: Document) -> str:
    raw = f"{d.created_at.isoformat()}|{d.id}".encode()
    return base64.urlsafe_b64encode(raw).decode()


def _decode(cursor: str) -> tuple[datetime, UUID]:
    try:
        at, last_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        return datetime.fromisoformat(at), UUID(last_id)
    except (ValueError, binascii.Error):
        raise ValidationFailed("The cursor is not valid.") from None


async def list_items(
    db: AsyncSession,
    *,
    org_id: UUID,
    group: str | None,
    kind: str | None,
    state: SearchState | None = None,
    q: str | None,
    cursor: str | None,
    limit: int,
) -> ItemsOut:
    limit = max(1, min(limit, repo.MAX_LIMIT))
    rows = await repo.list_items(
        db,
        org_id=org_id,
        group=group,
        kind=kind,
        state=state,
        q=q,
        after=_decode(cursor) if cursor else None,
        limit=limit + 1,  # one more tells whether there is a next page
    )
    page = rows[:limit]
    return ItemsOut(
        items=await _items_out(db, org_id, page),
        next=_encode(page[-1]) if len(rows) > limit else None,
    )


async def _item(db: AsyncSession, org_id: UUID, doc_id: UUID) -> Document:
    document = await repo.get_item(db, org_id=org_id, doc_id=doc_id)
    if document is None:
        raise NotFound("Library item not found.")
    return document


async def titles(
    db: AsyncSession, *, org_id: UUID, ids: list[UUID]
) -> dict[UUID, str | None]:
    """Titles of the org's library items among ``ids``; ids that are not its items are absent."""
    found = await repo.names(db, org_id=org_id, ids=ids) if ids else {}
    return {i: title for i, (title, _) in found.items()}


async def scope_items(
    db: AsyncSession, *, org_id: UUID, ids: Sequence[UUID | str]
) -> list[ScopeItem]:
    """The chosen places to search, by name and in order; one deleted since is ``gone``."""
    asked = [UUID(str(i)) for i in ids]
    if not asked:
        return []
    names = await sorting.names(db, org_id=org_id, ids=asked)
    items = await repo.names(db, org_id=org_id, ids=asked)
    out = []
    for i in asked:
        title, kind = (
            (names[i], "collection") if i in names else items.get(i, (None, "gone"))
        )
        out.append(ScopeItem.model_validate({"id": i, "title": title, "kind": kind}))
    return out


async def check_scope(
    db: AsyncSession,
    *,
    org_id: UUID,
    ids: Sequence[UUID] | None,
    had: Sequence[str] | None = None,
) -> list[str] | None:
    """The ids to keep (no repeats; none = the whole library = None). 422 when one is not the
    org's (the same answer for a foreign and an unknown id), unless it was chosen before
    (``had``) and deleted since: the person can still change the others."""
    unique = list(dict.fromkeys(str(i) for i in ids or ()))
    new = [i for i in unique if i not in (had or ())]
    if any(s.kind == "gone" for s in await scope_items(db, org_id=org_id, ids=new)):
        raise ScopeInvalid()
    return unique or None


async def scope_papers(
    db: AsyncSession, *, org_id: UUID, scope: Sequence[str]
) -> list[UUID]:
    """The items to search for a non-empty scope: those named, and what its collections hold now.
    May be empty (an empty collection): that is never the whole library."""
    ids = [UUID(i) for i in scope]
    held = await sorting.members(db, org_id=org_id, ids=ids)
    return list(dict.fromkeys([*ids, *held]))


def _page_out(p: DocumentPage) -> PageOut:
    return PageOut.model_validate(
        {
            "n": p.n,
            "width": p.width,
            "height": p.height,
            "text": p.text,
            "boxes": p.boxes,
        }
    )


async def page_of(
    db: AsyncSession, *, org_id: UUID, doc_id: UUID, n: int
) -> DocumentPage | None:
    """Page ``n`` (1-based) of one of the org's library items, None if it has no such item or page
    (pages exist once ``extract_pages`` has run): what evidence quotes are checked against."""
    document = await repo.get_item(db, org_id=org_id, doc_id=doc_id)
    if document is None:
        return None
    return await repo.page(db, org_id=org_id, sha256=document.sha256, n=n)


async def reader(
    db: AsyncSession, storage: Storage, *, org_id: UUID, doc_id: UUID
) -> ReaderOut:
    """What the reader needs: page text with line boxes, a short link to the PDF, or the saved
    page. Pages are empty until ``extract_pages`` has run."""
    document = await _item(db, org_id, doc_id)
    if document.kind == "web":
        html = (await storage.get(document.storage_key)).decode()
        return ReaderOut(pages=[], file_url=None, html=html)
    pages = await repo.pages_of(db, org_id=org_id, sha256=document.sha256)
    url = await storage.signed_url(document.storage_key, expires_in_s=FILE_URL_TTL_S)
    return ReaderOut(pages=[_page_out(p) for p in pages], file_url=url, html=None)


async def detail(
    db: AsyncSession, storage: Storage, *, org_id: UUID, doc_id: UUID
) -> ItemDetailOut:
    view = await reader(db, storage, org_id=org_id, doc_id=doc_id)
    document = await _item(db, org_id, doc_id)
    [item] = await _items_out(db, org_id, [document])
    return ItemDetailOut(
        **item.model_dump(),
        **view.model_dump(),
        links=await repo.links_of(db, org_id=org_id, doc_id=doc_id),
        collection_ids=await sorting.collection_ids_of(
            db, org_id=org_id, doc_id=doc_id
        ),
    )


async def patch(
    db: AsyncSession, *, org_id: UUID, doc_id: UUID, fields: dict[str, str | None]
) -> ItemOut:
    document = await _item(db, org_id, doc_id)
    values = {
        ("group_name" if k == "group" else k): (v.strip() or None) if v else None
        for k, v in fields.items()
    }
    await repo.set_meta(db, org_id=org_id, doc_id=doc_id, values=values)
    await db.commit()
    await db.refresh(document)
    [item] = await _items_out(db, org_id, [document])
    return item


async def retry_index(db: AsyncSession, *, org_id: UUID, doc_id: UUID) -> UUID:
    """Make a paper searchable again after a failed job. Returns the task; what is already done
    (pages read, texts embedded) is not done again."""
    if await knowledge_repository.paper(db, org_id=org_id, doc_id=doc_id) is None:
        raise NotFound("Paper not found, or switched off for your agents.")
    task_id = await queue_pages(db, org_id=org_id, document_id=doc_id)
    await db.commit()
    return task_id


async def index_status(db: AsyncSession, *, org_id: UUID) -> IndexOut:
    states = await knowledge_repository.search_states(db, org_id=org_id)
    return IndexOut(**Counter[str](states.values()))


async def graph_status(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> GraphOut:
    """The graph's own progress: it is built by another service, after the index."""
    if not rag.on():
        return GraphOut(status="off", papers=0, done=[])
    try:
        papers, done = await rag.progress(db, org_id=org_id)
    except UpstreamUnavailable:
        return GraphOut(status="unavailable", papers=0, done=[])
    status: Literal["done", "building", "tomorrow", "idle"]
    if len(done) == papers:
        status = "done"
    elif not await rag.graph_may_go_on(db, user_id):
        status = "tomorrow"
    else:
        status = "building" if await rag.queued(db, org_id=org_id) else "idle"
    return GraphOut(status=status, papers=papers, done=done)


async def build_graph(db: AsyncSession, *, org_id: UUID) -> None:
    """Start it again when nothing is working on it."""
    if not await rag.queued(db, org_id=org_id):
        await rag.queue_sync(db, org_id=org_id)
        await db.commit()


async def set_for_agents(
    db: AsyncSession, *, org_id: UUID, body: ForAgentsIn
) -> ForAgentsOut:
    """The person's switch (ADR 0080). Off: out of the old index now and out of every search; the
    rag service forgets the paper at its next job. On: indexed again from its pages."""
    if body.collection_id and not await sorting.collection_exists(
        db, org_id=org_id, collection_id=body.collection_id
    ):
        raise NotFound("Collection not found.")
    if body.document_ids and not await knowledge_repository.search_states(
        db, org_id=org_id, ids=body.document_ids
    ):
        raise NotFound("Paper not found.")
    changed = await knowledge_repository.set_for_agents(
        db,
        org_id=org_id,
        on=body.on,
        ids=body.document_ids,
        collection_id=body.collection_id,
    )
    if body.on:
        for doc_id in changed:
            await queue_pages(db, org_id=org_id, document_id=doc_id)
    elif changed:
        await knowledge_repository.drop_items(db, org_id=org_id, ids=changed)
        await rag.queue_sync(db, org_id=org_id)
    await db.commit()
    return ForAgentsOut(changed=len(changed))


# --- extraction (the task body) and saved web pages --------------------------------------------


async def _drop(db: AsyncSession, storage: Storage, document: Document) -> None:
    """The item's row (its index, links and quotes go by cascade), its pages when no other copy
    uses them, then its file. Commits."""
    key, sha, org_id = document.storage_key, document.sha256, document.org_id
    await db.delete(document)
    await db.flush()
    await repo.drop_unused_pages(db, org_id=org_id, sha256=sha)
    await rag.queue_sync(db, org_id=org_id)
    await db.commit()
    # after the commit: a failure leaves an orphan object, never a row
    await storage.delete(key)


async def delete_item(
    db: AsyncSession, storage: Storage, *, org_id: UUID, doc_id: UUID
) -> None:
    await _drop(db, storage, await _item(db, org_id, doc_id))


async def extract_pages(
    db: AsyncSession, storage: Storage, *, org_id: UUID, document_id: UUID
) -> None:
    """Idempotent and AI-free: pages are read once per file hash; a second copy of the same file
    reuses them. Then the title / DOI are filled in, "merge?" suggestions opened and the item queued
    for the knowledge index."""
    document = await repo.get_item(db, org_id=org_id, doc_id=document_id)
    if document is None:
        return
    stored = await repo.pages_of(db, org_id=org_id, sha256=document.sha256)
    if not stored:
        data = await storage.get(document.storage_key)
        found = await asyncio.to_thread(
            page_tools.extract_pages, data
        )  # may raise ExtractFailed
        await repo.add_pages(db, org_id=org_id, sha256=document.sha256, pages=found)
        stored = await repo.pages_of(db, org_id=org_id, sha256=document.sha256)
    if stored:
        await repo.fill_meta(
            db,
            org_id=org_id,
            doc_id=document.id,
            title=page_tools.title_of(stored[0].text),
            doi=page_tools.doi_of("\n".join(p.text for p in stored[:2])),
        )
        await db.refresh(document)
        await sorting.suggest_merges(db, org_id=org_id, doc=document)
        if document.for_agents:
            await knowledge.queue_index(db, org_id=org_id, document_id=document.id)
            await rag.queue_sync(db, org_id=org_id)
    await db.commit()


async def save_web_page(
    db: AsyncSession,
    storage: Storage,
    *,
    org_id: UUID,
    uploaded_by: UUID | None,
    url: str,
    title: str | None,
    html: str,
) -> Document:
    """Keep a page as an item: sanitised HTML (no scripts, handlers, frames or forms), its address
    as a link, and "merge?" suggestions against what is already there. The caller got ``html``
    from its own fetch (this does not fetch)."""
    url = page_tools.clean_text(url)
    html = page_tools.clean_text(html)
    title = page_tools.clean_text(title) if title else title
    parts = urlparse(url)
    if parts.scheme not in ("http", "https") or not parts.netloc or len(url) > MAX_URL:
        raise ValidationFailed("The page address is not valid.")
    clean = page_tools.sanitise_html(html)
    document = await _store(
        db,
        storage,
        org_id=org_id,
        uploaded_by=uploaded_by,
        kind="web",
        data=clean.encode(),
        mime="text/html",
        max_bytes=MAX_UPLOAD_BYTES,
    )
    document.title = " ".join((title or parts.netloc).split())[: page_tools.MAX_TITLE]
    await repo.add_link(db, org_id=org_id, doc_id=document.id, url=url)
    await sorting.suggest_merges(db, org_id=org_id, doc=document)
    await db.commit()
    return document


# --- collections ------------------------------------------------------------------------------


async def list_collections(db: AsyncSession, *, org_id: UUID) -> list[CollectionOut]:
    return [
        CollectionOut(id=c.id, name=c.name, count=n, papers=papers, for_agents=on)
        for c, n, papers, on in await sorting.list_collections(db, org_id=org_id)
    ]


async def create_collection(
    db: AsyncSession, *, org_id: UUID, name: str
) -> CollectionOut:
    new_id = await sorting.create_collection(db, org_id=org_id, name=name.strip())
    if new_id is None:
        raise Conflict("You already have a collection with this name.")
    await db.commit()
    return CollectionOut(id=new_id, name=name.strip(), count=0, papers=0, for_agents=0)


async def delete_collection(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID
) -> None:
    if not await sorting.delete_collection(
        db, org_id=org_id, collection_id=collection_id
    ):
        raise NotFound("Collection not found.")
    await db.commit()


async def add_to_collection(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID, doc_id: UUID
) -> None:
    if not await sorting.collection_exists(
        db, org_id=org_id, collection_id=collection_id
    ):
        raise NotFound("Collection not found.")
    await _item(db, org_id, doc_id)
    await sorting.add_to_collection(
        db, org_id=org_id, collection_id=collection_id, doc_id=doc_id
    )
    await db.commit()


async def remove_from_collection(
    db: AsyncSession, *, org_id: UUID, collection_id: UUID, doc_id: UUID
) -> None:
    if not await sorting.collection_exists(
        db, org_id=org_id, collection_id=collection_id
    ):
        raise NotFound("Collection not found.")
    await sorting.remove_from_collection(
        db, org_id=org_id, collection_id=collection_id, doc_id=doc_id
    )
    await db.commit()


# --- tidy suggestions ---------------------------------------------------------------------------


def _tidy_item(d: Document) -> TidyItemOut:
    return TidyItemOut(id=d.id, title=d.title, kind=d.kind)


async def list_tidy(db: AsyncSession, *, org_id: UUID) -> list[TidyOut]:
    out = []
    for s in await sorting.open_suggestions(db, org_id=org_id):
        first = await repo.get_item(db, org_id=org_id, doc_id=s.doc_id)
        second = await repo.get_item(db, org_id=org_id, doc_id=s.other_doc_id)
        if first and second:
            out.append(
                TidyOut(
                    id=s.id,
                    reason=s.reason,
                    first=_tidy_item(first),
                    second=_tidy_item(second),
                )
            )
    return out


async def _suggestion(
    db: AsyncSession, org_id: UUID, suggestion_id: UUID
) -> TidySuggestion:
    found = await sorting.get_suggestion(db, org_id=org_id, suggestion_id=suggestion_id)
    if found is None:
        raise NotFound("Suggestion not found.")
    return found


async def dismiss_tidy(db: AsyncSession, *, org_id: UUID, suggestion_id: UUID) -> None:
    await _suggestion(db, org_id, suggestion_id)
    await sorting.dismiss_suggestion(db, org_id=org_id, suggestion_id=suggestion_id)
    await db.commit()


async def accept_tidy(
    db: AsyncSession, storage: Storage, *, org_id: UUID, suggestion_id: UUID
) -> UUID:
    """Merge the two items into the older one: collections and links of both stay with it, the
    other item and its file go. Returns the id of the item that stays."""
    # Claim the suggestion first: a second accept finds nothing and gets a 404.
    pair_ids = await sorting.claim_suggestion(
        db, org_id=org_id, suggestion_id=suggestion_id
    )
    if pair_ids is None:
        raise NotFound("Suggestion not found.")
    pair = [await _item(db, org_id, i) for i in pair_ids]
    if pair[0].kind != pair[1].kind:
        await db.rollback()  # puts the suggestion back
        raise Conflict(
            "A paper and a saved web page cannot be merged.", code="different_kinds"
        )
    keep, drop = sorted(pair, key=lambda d: (d.created_at, d.id))
    await sorting.move_relations(db, org_id=org_id, from_id=drop.id, to_id=keep.id)
    await repo.fill_meta(
        db, org_id=org_id, doc_id=keep.id, title=drop.title, doi=drop.doi
    )
    kept = keep.id
    await _drop(db, storage, drop)
    return kept


async def added_between(
    db: AsyncSession, *, org_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, str | None, datetime]]:
    return await repo.added_between(db, org_id=org_id, start=start, end=end)
