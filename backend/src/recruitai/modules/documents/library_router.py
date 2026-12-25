"""HTTP only: the library of papers and saved web pages (ADR 0058)."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    Conflict,
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import limit_ai
from recruitai.core.storage import Storage, get_storage_dependency
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.documents import library
from recruitai.modules.documents.library_schemas import (
    MAX_SCOPE,
    CollectionIn,
    CollectionItemIn,
    CollectionOut,
    ForAgentsIn,
    ForAgentsOut,
    GraphOut,
    IndexAccepted,
    IndexOut,
    ItemDetailOut,
    ItemOut,
    ItemPatch,
    ItemsOut,
    MergedOut,
    ReaderOut,
    ScopeItem,
    TidyOut,
)
from recruitai.modules.documents.models import SearchState

router = APIRouter(prefix="/api/v1/library", tags=["library"])

Ctx = Annotated[OrgContext, Depends(get_org_context)]
Db = Annotated[AsyncSession, Depends(get_db)]
Files = Annotated[Storage, Depends(get_storage_dependency)]
_401 = problem_responses(Unauthorized)
_404 = problem_responses(Unauthorized, NotFound)


@router.get(
    "",
    response_model=ItemsOut,
    responses=problem_responses(Unauthorized, ValidationFailed),
)
async def list_library(
    ctx: Ctx,
    db: Db,
    group: Annotated[str | None, Query(max_length=64)] = None,
    kind: Literal["paper", "web"] | None = None,
    state: SearchState | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = library.DEFAULT_LIMIT,
) -> ItemsOut:
    """Papers and saved web pages, newest first. Filter by group, kind, `search_state` (papers) and a
    word of the title;
    pass the previous answer's `next` as `cursor` for the next page."""
    return await library.list_items(
        db,
        org_id=ctx.org_id,
        group=group,
        kind=kind,
        state=state,
        q=q,
        cursor=cursor,
        limit=limit,
    )


@router.get("/collections", response_model=list[CollectionOut], responses=_401)
async def list_collections(ctx: Ctx, db: Db) -> list[CollectionOut]:
    """Your collections with the number of items in each."""
    return await library.list_collections(db, org_id=ctx.org_id)


@router.get(
    "/scope",
    response_model=list[ScopeItem],
    responses=problem_responses(Unauthorized, ValidationFailed),
)
async def scope_items(
    ctx: Ctx,
    db: Db,
    ids: Annotated[list[UUID], Query(min_length=1, max_length=MAX_SCOPE)],
) -> list[ScopeItem]:
    """The names of the places a search is limited to (a flow keeps only their ids)."""
    return await library.scope_items(db, org_id=ctx.org_id, ids=ids)


@router.post(
    "/collections",
    status_code=201,
    response_model=CollectionOut,
    responses=problem_responses(Unauthorized, Conflict),
)
async def create_collection(body: CollectionIn, ctx: Ctx, db: Db) -> CollectionOut:
    """Create a collection. Names are unique per account."""
    return await library.create_collection(db, org_id=ctx.org_id, name=body.name)


@router.delete("/collections/{collection_id}", status_code=204, responses=_404)
async def delete_collection(collection_id: UUID, ctx: Ctx, db: Db) -> Response:
    """Delete a collection. Its items stay in the library."""
    await library.delete_collection(db, org_id=ctx.org_id, collection_id=collection_id)
    return Response(status_code=204)


@router.post("/collections/{collection_id}/items", status_code=204, responses=_404)
async def add_collection_item(
    collection_id: UUID, body: CollectionItemIn, ctx: Ctx, db: Db
) -> Response:
    """Put an item into a collection (again is fine)."""
    await library.add_to_collection(
        db, org_id=ctx.org_id, collection_id=collection_id, doc_id=body.document_id
    )
    return Response(status_code=204)


@router.delete(
    "/collections/{collection_id}/items/{document_id}", status_code=204, responses=_404
)
async def remove_collection_item(
    collection_id: UUID, document_id: UUID, ctx: Ctx, db: Db
) -> Response:
    """Take an item out of a collection. The item stays in the library."""
    await library.remove_from_collection(
        db, org_id=ctx.org_id, collection_id=collection_id, doc_id=document_id
    )
    return Response(status_code=204)


@router.get("/tidy", response_model=list[TidyOut], responses=_401)
async def list_tidy(ctx: Ctx, db: Db) -> list[TidyOut]:
    """ "Merge these two?" suggestions: items with the same title or the same DOI."""
    return await library.list_tidy(db, org_id=ctx.org_id)


@router.post("/tidy/{suggestion_id}/accept", response_model=MergedOut, responses=_404)
async def accept_tidy(
    suggestion_id: UUID, ctx: Ctx, db: Db, storage: Files
) -> MergedOut:
    """Merge the two items into the older one. Collections and links of both are kept."""
    kept = await library.accept_tidy(
        db, storage, org_id=ctx.org_id, suggestion_id=suggestion_id
    )
    return MergedOut(kept=kept)


@router.post("/tidy/{suggestion_id}/dismiss", status_code=204, responses=_404)
async def dismiss_tidy(suggestion_id: UUID, ctx: Ctx, db: Db) -> Response:
    """Hide a suggestion. It does not come back for the same two items."""
    await library.dismiss_tidy(db, org_id=ctx.org_id, suggestion_id=suggestion_id)
    return Response(status_code=204)


@router.get("/index", response_model=IndexOut, responses=_401)
async def index_status(ctx: Ctx, db: Db) -> IndexOut:
    """How many of your papers agents can search, and how many they cannot, by reason."""
    return await library.index_status(db, org_id=ctx.org_id)


@router.get("/graph", response_model=GraphOut, responses=_401)
async def graph_status(ctx: Ctx, db: Db) -> GraphOut:
    """How far the graph across your papers is built."""
    return await library.graph_status(db, org_id=ctx.org_id, user_id=ctx.user_id)


@router.post(
    "/graph",
    status_code=202,
    # Building costs model calls: App Check applies (core/app_check.py).
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses=_401,
)
async def build_graph(ctx: Ctx, db: Db) -> None:
    """Go on building the graph now. Nothing already done is done or paid again."""
    await library.build_graph(db, org_id=ctx.org_id)


@router.post(
    "/for-agents",
    response_model=ForAgentsOut,
    # Switching on costs model calls: App Check applies (core/app_check.py).
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses=_404,
)
async def set_for_agents(body: ForAgentsIn, ctx: Ctx, db: Db) -> ForAgentsOut:
    """Choose which papers your agents may read: some papers, or all those of a collection. Off
    takes them out of the search index (no more AI cost); on indexes them in the background."""
    return await library.set_for_agents(db, org_id=ctx.org_id, body=body)


@router.get("/{doc_id}", response_model=ItemDetailOut, responses=_404)
async def read_item(doc_id: UUID, ctx: Ctx, db: Db, storage: Files) -> ItemDetailOut:
    """One item: details, links, collections and the pages for the reader."""
    return await library.detail(db, storage, org_id=ctx.org_id, doc_id=doc_id)


@router.delete("/{doc_id}", status_code=204, responses=_404)
async def delete_item(doc_id: UUID, ctx: Ctx, db: Db, storage: Files) -> None:
    """Delete a paper or a saved page for good: its file, its place in collections, its search
    index and the quotes agents took from it."""
    await library.delete_item(db, storage, org_id=ctx.org_id, doc_id=doc_id)


@router.patch("/{doc_id}", response_model=ItemOut, responses=_404)
async def patch_item(doc_id: UUID, body: ItemPatch, ctx: Ctx, db: Db) -> ItemOut:
    """Rename an item or set its group (an empty group clears it)."""
    return await library.patch(
        db, org_id=ctx.org_id, doc_id=doc_id, fields=body.model_dump(exclude_unset=True)
    )


@router.post(
    "/{doc_id}/index",
    status_code=202,
    response_model=IndexAccepted,
    # Indexing costs a model call: App Check applies (core/app_check.py).
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses=_404,
)
async def index_item(doc_id: UUID, ctx: Ctx, db: Db) -> IndexAccepted:
    """Try again to make a paper searchable by your agents (its `search_state` is `pending`).
    Asking twice is fine: nothing already done is done again."""
    return IndexAccepted(
        task_id=await library.retry_index(db, org_id=ctx.org_id, doc_id=doc_id)
    )


@router.get("/{doc_id}/pages", response_model=ReaderOut, responses=_404)
async def read_pages(doc_id: UUID, ctx: Ctx, db: Db, storage: Files) -> ReaderOut:
    """What the reader draws. `pages` hold the text and line boxes (fractions 0-1 of the page);
    `file_url` is a short-lived link to the PDF; `html` is the sanitised saved page of a web item."""
    return await library.reader(db, storage, org_id=ctx.org_id, doc_id=doc_id)
