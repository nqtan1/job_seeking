"""The library's GraphRAG service, seen from the app (ADR 0078): every call to it is here. ``sync`` is
the one job that keeps it in step with the library: it compares the two and does the next piece of
work, so a new paper, an old library, a deletion, a changed model and a failure need no code of
their own. No FastAPI imports."""

import asyncio
import logging
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai import usage
from recruitai.ai.gateway import QuotaExceeded
from recruitai.ai.metering import Meter
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.sensitive import hide
from recruitai.core.tasks import BATCH, enqueue, find_queued
from recruitai.core.tool_calls import service_token
from recruitai.modules.documents import knowledge_repository as repo

logger = logging.getLogger(__name__)

SYNC_TASK = "documents:rag_sync"  # registered by the worker
SYNC_KIND = "documents.rag_sync"
MAX_TRIES = 24  # an hour apart, then the next upload, deletion or search starts again
TOOL = "knowledge_search"  # whose settings hold the person's own model
OWN_MODELS = ("embed_model", "rerank_model", "extract_model")
_TIMEOUT_S = 170.0  # one slice: a few model calls
_SEARCH_TIMEOUT_S = 60.0


@dataclass(frozen=True)
class Passage:
    document_id: UUID
    page: int
    text: str


@dataclass(frozen=True)
class Found:
    passages: list[Passage]
    facts: list[dict[str, Any]]  # source, relation, target, document_id, page
    missing: list[UUID]  # papers it does not hold (yet) under the current models


def on() -> bool:
    return bool(get_settings().rag_url)


def http_client(headers: dict[str, str], timeout: float) -> httpx.AsyncClient:
    return httpx.AsyncClient(headers=headers, timeout=timeout)


async def _call(
    method: str, path: str, body: dict[str, Any] | None = None, *, timeout: float = 30
) -> Any:
    """The service's JSON. Whatever goes wrong is one clean error with a fixed code."""
    base = (get_settings().rag_url or "").rstrip("/")
    try:
        headers = {}
        if base.startswith("https://"):  # Cloud Run: an ID token of this account
            headers["Authorization"] = f"Bearer {await service_token(base)}"
        async with http_client(headers, timeout) as client:
            r = await client.request(method, f"{base}/v1{path}", json=body)
        if r.is_success:
            return r.json() if r.content else None
        code = str(r.json().get("code") or "")
    except Exception as exc:  # noqa: BLE001  (network, token, a proxy's page: a fixed code)
        logger.warning("rag call failed", extra={"error_type": type(exc).__name__})
        raise UpstreamUnavailable(code="rag_unavailable") from None
    known = code if code.startswith("model_") and code.isascii() else "rag_unavailable"
    logger.warning("rag call refused", extra={"error_code": known})
    raise UpstreamUnavailable(code=known)


@asynccontextmanager
async def _paid(
    db: AsyncSession, org_id: UUID, user_id: UUID, feature: str
) -> AsyncIterator[Meter]:
    async with usage.tracked_call(
        db,
        org_id=org_id,
        user_id=user_id,
        feature=feature,
        model="rag",  # replaced by the model the service says it used
        quota=get_settings().ai_daily_quota_per_user,
    ) as meter:
        yield meter


def _count(meter: Meter, used: dict[str, Any]) -> None:
    meter.model, meter.own = used["model"] or None, used["own"]
    meter.count(input=used["input"], output=used["output"])


async def _own_models(db: AsyncSession, org_id: UUID) -> dict[str, str] | None:
    """The person's own model server, from the tool's settings. None: the service's default."""
    if not get_settings().rag_model_servers:
        return None
    call = registry.Call(db, None, org_id, None, None, {"tool": TOOL})
    values = await registry.read("tool_settings", call) or {}
    server = values.get("model_server")
    if server not in get_settings().rag_model_servers:  # none, or no longer offered
        return None
    own = {name: str(values.get(name) or "").strip() for name in OWN_MODELS}
    if not any(own.values()):
        return None
    return {"base_url": server, "api_key": values.get("model_key", ""), **own}


# --- keeping it in step -------------------------------------------------------------------------


async def queue_sync(
    db: AsyncSession, *, org_id: UUID, at: datetime | None = None, tries: int = 0
) -> None:
    """In the caller's transaction. One job per library at a time, behind what a person waits for."""
    if on():
        await enqueue(
            db,
            task=SYNC_TASK,
            org_id=org_id,
            kind=SYNC_KIND,
            task_kwargs={"org_id": str(org_id), "tries": tries},
            lock=f"rag:{org_id}",
            schedule_at=at,
            priority=BATCH,
        )


async def queued(db: AsyncSession, *, org_id: UUID) -> bool:
    return await find_queued(db, org_id=org_id, kind=SYNC_KIND) is not None


async def _held(
    db: AsyncSession, org_id: UUID, own: dict[str, str] | None, *, timeout: float = 30
) -> dict[UUID, dict[str, Any]]:
    """What the service holds of each paper, under these models."""
    await db.commit()  # nothing held open across the network
    path, body = f"/orgs/{org_id}/status", {"models": own}
    return {UUID(s["id"]): s for s in await _call("POST", path, body, timeout=timeout)}


async def progress(db: AsyncSession, *, org_id: UUID) -> tuple[int, list[UUID]]:
    """(papers that can be in the graph, those completely in it). An upload whose AI nobody is left
    to pay for never gets there: it is not counted."""
    papers = await repo.readable_papers(db, org_id=org_id)
    held = await _held(db, org_id, await _own_models(db, org_id), timeout=15)
    done = [
        doc
        for doc, sha, _ in papers
        if (state := held.get(doc)) and state["version"] == sha and state["done"]
    ]
    payable = {doc for doc, _, user in papers if user is not None}
    return len(payable | set(done)), done


Next = Literal["done", "again", "tomorrow"]


def tomorrow() -> datetime:
    """Just after the daily limits start again (UTC)."""
    day = datetime.now(UTC) + timedelta(days=1)
    return day.replace(hour=0, minute=10, second=0, microsecond=0)


async def sync(db: AsyncSession, *, org_id: UUID, tries: int = 0) -> Next:
    """Forget the papers that are gone, then one slice of work on one paper: those not searchable
    yet come first, then the graph of the oldest. The uploader's AI quota pays (nobody left to
    pay: the paper is skipped). After a failure (``tries``) the next paper in line gets its turn, so
    one that always fails does not hold up the rest."""
    if not on():
        return "done"
    own = await _own_models(db, org_id)
    papers = await repo.readable_papers(db, org_id=org_id)
    held = await _held(db, org_id, own)
    root = f"/orgs/{org_id}"
    for gone in held.keys() - {i for i, _, _ in papers}:
        await _call("DELETE", f"{root}/documents/{gone}")

    todo = []
    for doc, sha, user in papers:
        state = held.get(doc, {})
        same = state.get("version") == sha
        ready, done = same and state["ready"], same and state["done"]
        if user is not None and not done:
            todo.append((ready, same, doc, sha, user))
    if not todo:
        return "done"
    todo.sort(key=lambda t: t[0])
    first = [t for t in todo if t[0] == todo[0][0]]
    ready, same, doc, sha, user = first[tries % len(first)]
    if ready and not await graph_may_go_on(db, user):
        return "tomorrow"
    if not same:
        await _send(db, org_id, doc, sha)
    try:
        async with _paid(db, org_id, user, "rag_index") as meter:
            step = await _call(
                "POST", f"{root}/documents/{doc}/advance", {"models": own},
                timeout=_TIMEOUT_S,
            )  # fmt: skip
            _count(meter, step["usage"])
    except QuotaExceeded:
        return "tomorrow"
    return "again"


async def _send(db: AsyncSession, org_id: UUID, doc: UUID, sha: str) -> None:
    pages = await repo.page_texts(db, org_id=org_id, sha256=sha)
    await db.commit()
    safe = await asyncio.to_thread(lambda: [(n, hide(t)) for n, t in pages])
    body = {"version": sha, "pages": [{"n": n, "text": t} for n, t in safe]}
    await _call("PUT", f"/orgs/{org_id}/documents/{doc}", body, timeout=60)
    # deleted while it was on its way (the whole account, whose jobs go too): nothing would
    # ever take it out again
    if await repo.paper(db, org_id=org_id, doc_id=doc) is None:
        await _call("DELETE", f"/orgs/{org_id}/documents/{doc}")
    await db.commit()


async def graph_may_go_on(db: AsyncSession, user_id: UUID) -> bool:
    """The graph is a bonus: it leaves half of the person's day for what they ask themselves."""
    calls, spent = await usage.used_today(db, user_id=user_id)
    quota = await usage.effective_quota(
        db, user_id=user_id, quota=get_settings().ai_daily_quota_per_user
    )
    tokens = await usage.effective_token_quota(db, user_id=user_id)
    await db.commit()
    return calls * 2 < quota and spent * 2 < tokens


async def delete_org(org_id: UUID) -> None:
    if on():
        await _call("DELETE", f"/orgs/{org_id}")


async def export(org_id: UUID) -> dict[str, list[dict[str, Any]]]:
    """What the graph says about the person's papers, for the data export."""
    if not on():
        return {}
    return {"knowledge_graph": await _call("GET", f"/orgs/{org_id}/graph")}


# --- searching ----------------------------------------------------------------------------------


async def search(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, query: str, k: int,
    document_ids: Sequence[UUID] | None,
) -> Found | None:  # fmt: skip
    """None when the service cannot answer: the caller uses the old index. The papers are named in
    the call, so one deleted a moment ago is never quoted."""
    papers = await repo.readable_papers(db, org_id=org_id, ids=document_ids)
    if not papers:
        return Found([], [], [])
    try:
        own = await _own_models(db, org_id)
        body = {
            "query": hide(query), "k": k, "models": own,
            "document_ids": [str(i) for i, _, _ in papers],
        }  # fmt: skip
        async with _paid(db, org_id, user_id, "rag_search") as meter:
            got = await _call(
                "POST", f"/orgs/{org_id}/search", body, timeout=_SEARCH_TIMEOUT_S
            )
            _count(meter, got["usage"])
    except UpstreamUnavailable:
        return None
    missing = [UUID(i) for i in got["missing"]]
    if missing and not await queued(db, org_id=org_id):
        await queue_sync(db, org_id=org_id)
        await db.commit()
    hits = [Passage(UUID(h["document_id"]), h["page"], h["text"]) for h in got["hits"]]
    # what it holds of a missing paper is half read: the old index answers for that one
    return Found(
        [h for h in hits if h.document_id not in missing], got["facts"], missing
    )
