"""Runs a tool where it lives (ADR 0043): on the tools service over MCP when ``TOOLS_URL`` is set,
in-process otherwise. Chat, confirmed actions, flow steps and the Tools page all come through here,
so a tool behaves the same whoever calls it. Caps, quotas and proposals stay with the caller."""

import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast
from uuid import UUID

import anyio
import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp_types import RequestParamsMeta
from mcp_types.version import LATEST_MODERN_VERSION
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from recruitai.config import get_settings
from recruitai.core import secrets, throttle
from recruitai.core import tools as registry
from recruitai.core.authority import (
    Actor,
    Decision,
    Denied,
    Facts,
    NeedsReview,
    Via,
    decide,
)
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError
from recruitai.core.throttle import RateHit
from recruitai.core.tools import Call, Tool, ToolFailed

logger = logging.getLogger(__name__)

META = "recruitai/context"  # the tenant of a call travels here, never in the model's arguments
_CODE = re.compile(r"[a-z][a-z0-9_]*")  # AppError codes are snake_case
_TOKEN_TTL_S = 45 * 60  # Google ID tokens live 1 h
_tokens: dict[str, tuple[str, float]] = {}  # audience -> (token, fetched at)


class ToolsUnavailable(ToolFailed):
    code = "tools_unavailable"
    default_detail = "The tools service did not answer. Try again in a minute."


def remote(tool: Tool) -> bool:
    return tool.mcp and bool(get_settings().tools_url)


# A 5xx is an outage (UpstreamUnavailable, a down connector, an internal error) except in the
# 502 family of ToolFailed, which mostly carries the user's side (no job, a refused address, a
# daily limit): among 502s only these codes mean the tool itself is broken. 4xx never count.
_BROKEN_502 = frozenset(
    {"tool_failed", "tools_unavailable", "search_unavailable", "delivery_unknown"}
)


def _broken(exc: AppError) -> bool:
    status = int(exc.status_code)
    return status >= 500 and (status != 502 or exc.code in _BROKEN_502)


_HOUR = 3600
_COUNT_TIMEOUT_S = 0.5


# The facts of a call, the cap claim and the audit row come from the agents module (core imports no
# module), registered once at import time like the readers in ``core.tools``.
FactsReader = Callable[[Actor, Tool, Call], Awaitable[Facts]]
CapClaim = Callable[[Actor, Tool, Call], Awaitable[None]]
Recorder = Callable[[Actor, Tool, Call, Decision], Awaitable[None]]
_facts: FactsReader | None = None
_claim: CapClaim | None = None
_record: Recorder | None = None


def register_facts(reader: FactsReader, record: Recorder) -> None:
    global _facts, _record
    _facts, _record = reader, record


def register_cap(claim: CapClaim) -> None:
    global _claim
    _claim = claim


async def invoke(
    tool: Tool, call: Call, *, actor: Actor, local: bool = False
) -> dict[str, str]:
    """Every tool call of the app comes through here (the tools service runs handlers directly),
    so the authority gate (ADR 0054) runs here once, and the outcome is counted here once, for the
    Tools page's health (``status``). ``local``: never on the tools service."""
    await bind_org(
        call.db, actor.org_id
    )  # row-level security (ADR 0055): every caller, one place
    known = True
    if registry.org_prefix(
        tool.id
    ):  # a tool of the actor's own org, never the caller's copy
        found = await registry.org_tool(call.db, actor.org_id, tool.id)
        tool, known = found or tool, found is not None
    await _gate(tool, call, actor, known=known)
    try:
        out = await _invoke(tool, call, local=local)
    except AppError as exc:
        await _count(call, tool.id, ok=not _broken(exc))
        raise
    except Exception:
        await _count(call, tool.id, ok=False)
        raise
    await _count(call, tool.id, ok=True)
    return out


def person_actor(org_id: UUID, user_id: UUID | None, via: Via) -> Actor:
    """A person at the screen (chat, or a card or button they just used) at level 3."""
    return Actor(org_id, user_id, "owner", via, person_present=True)


async def _gate(tool: Tool, call: Call, actor: Actor, *, known: bool = True) -> None:
    """Read the facts, decide, claim the cap (allowed only), then write one audit row for every
    non-read call and every refusal, so a refusal after the claim never leaves an ``allow`` row.
    A refusal is committed: the caller ends there."""
    if _facts is None or _record is None:
        raise RuntimeError("authority facts are not registered")
    facts = await _facts(actor, tool, call)
    if not known:  # not this org's, or not approved: refused as not set up
        facts = replace(facts, enabled=False)
    decision = decide(actor, tool, facts)
    if decision.outcome == "allow" and tool.cap and _claim is not None:
        try:
            await _claim(actor, tool, call)
        except Denied as exc:
            decision = Decision("deny", exc.reason)
    if decision.outcome == "allow":
        if tool.effect != "read":
            await _record(actor, tool, call, decision)
        return
    await _record(actor, tool, call, decision)
    await call.db.commit()
    if decision.outcome == "review":
        raise NeedsReview(decision.reason, {"tool": tool.id})
    raise Denied(decision.reason)


async def _count(call: Call, tool_id: str, *, ok: bool) -> None:
    """One hourly window per tool and outcome in ``rate_hits`` (keys only, never arguments or
    answers), on the caller's engine (API or worker) in its own short transaction, so the
    caller's transaction is untouched; never breaks the call."""
    bind = (
        call.db.bind
    )  # an engine, or a connection in tests: count on its engine either way
    engine = bind if isinstance(bind, AsyncEngine) else getattr(bind, "engine", None)
    if engine is None:
        return
    # bounded: in-process the caller still holds a pooled connection, so a busy pool must
    # never stall the call for the sake of a health count
    with anyio.move_on_after(_COUNT_TIMEOUT_S) as scope:
        try:
            await throttle.count(
                engine, f"tool:{tool_id}:{'ok' if ok else 'fail'}", per_s=_HOUR
            )
        except SQLAlchemyError as exc:  # health is best effort: the call goes on
            logger.warning(
                "tool outcome not counted",
                extra={"tool": tool_id, "error_type": type(exc).__name__},
            )
    if scope.cancelled_caught:
        logger.warning(
            "tool outcome not counted", extra={"tool": tool_id, "error_type": "timeout"}
        )


async def _invoke(tool: Tool, call: Call, *, local: bool = False) -> dict[str, str]:
    if registry.org_prefix(tool.id):
        return await registry.run_org_tool(call, tool)
    url = get_settings().tools_url
    if local or not (tool.mcp and url):
        return await registry.handler(tool.id)(call)
    # nothing held open across the network; the tool commits its own writes
    await call.db.commit()
    # an open map (extra keys allowed), which mypy cannot express yet (PEP 728)
    meta = cast(
        RequestParamsMeta,
        {
            META: {
                "org_id": str(call.org_id),
                "user_id": str(call.user_id) if call.user_id else None,
                "job_id": str(call.job_id) if call.job_id else None,
                "scope": list(call.scope),
            }
        },
    )
    # derived, not guessed: each AI use may take a full model call
    timeout = get_settings().ai_call_timeout_s * (tool.ai_uses + 1) + 10
    try:
        async with await _client(url, timeout) as client:
            result = await client.call_tool(tool.id, call.values, meta=meta)
    except Exception as exc:  # noqa: BLE001  (a fixed code, never exception text)
        logger.warning(
            "tools service call failed",
            extra={"tool": tool.id, "error_type": type(exc).__name__},
        )
        raise ToolsUnavailable() from None
    data: dict[str, Any] = result.structured_content or {}
    if result.is_error:
        raise _error(data)
    return {k: str(v) for k, v in data.items()}


def _error(data: dict[str, Any]) -> ToolFailed:
    """The service's AppError again, same code, status and (app-written) detail, so a call
    behaves the same in-process and remote (a 404 stays a 404, a 503 a 503)."""
    code = str(data.get("code") or "")
    detail = str(data.get("detail") or "")[:300] or None
    err = ToolFailed(detail, code=code if _CODE.fullmatch(code) else "tool_failed")
    status = data.get("status")
    if isinstance(status, int) and 400 <= status < 600:
        err.status_code = status
    return err


State = Literal["working", "unavailable", "untried"]
Reason = Literal["not_configured", "failing", "service_down"]
Hits = list[tuple[datetime, bool, int]]  # (hourly window start, ok, count)


async def status(
    db: AsyncSession | None = None, org_id: UUID | None = None
) -> dict[str, Any]:
    """The Tools page's health check, on demand only (an idle service must stay at zero): the
    service answers, and each tool's state from its counted outcomes (one read of ``rate_hits``)."""
    service = await _service()
    now = datetime.now(UTC)
    hits: dict[str, Hits] = {}
    for key, start, count in await _outcomes(db, since=now - timedelta(days=1)):
        _, tool_id, outcome = key.split(":")
        hits.setdefault(tool_id, []).append((start, outcome == "ok", count))
    settings = get_settings()
    mine = (
        set(await secrets.names(db, org_id, "setting.")) if db and org_id else set()
    )  # keys the person typed in the app count as set up
    service["tools"] = {
        t.id: _entry(
            hits.get(t.id, []),
            health(
                configured=all(
                    getattr(settings, n) or secrets.own_name(n) in mine for n in t.needs
                ),
                service_down=t.mcp and not service["ok"],
                hits=hits.get(t.id, []),
                now=now,
            ),
        )
        for t in registry.all().values()
        if not t.chat_only and (t.flag is None or getattr(settings, t.flag))
    }
    return service


def _entry(hits: Hits, verdict: tuple[State, Reason | None]) -> dict[str, Any]:
    """The verdict, and the start of the newest hourly window with an ok / a failed outcome."""

    def last(ok: bool) -> datetime | None:
        return max((at for at, good, _ in hits if good is ok), default=None)

    state, reason = verdict
    return {
        "state": state,
        "reason": reason,
        "last_ok": last(True),
        "last_fail": last(False),
    }


async def _outcomes(
    db: AsyncSession | None, *, since: datetime
) -> list[tuple[str, datetime, int]]:
    if db is None:  # the service check alone (tools service tests)
        return []
    keys = [f"tool:{t}:{o}" for t in registry.all() for o in ("ok", "fail")]
    query = select(RateHit.key, RateHit.window_start, RateHit.count).where(
        RateHit.key.in_(keys), RateHit.window_start >= since
    )
    return [(k, at, n) for k, at, n in await db.execute(query)]


def health(
    *, configured: bool, service_down: bool, hits: Hits, now: datetime
) -> tuple[State, Reason | None]:
    """First match wins: a Setting in ``Tool.needs`` unset -> unavailable/not_configured; served
    remotely and the service does not answer -> unavailable/service_down; more failures than
    successes in this hour and the last, or failures and no success in 24 h -> unavailable/failing;
    a success in 24 h -> working; else untried. A 4xx (the user's input) counts as a success."""
    if not configured:
        return "unavailable", "not_configured"
    if service_down:
        return "unavailable", "service_down"

    def total(ok: bool, hours: int) -> int:
        since = now - timedelta(hours=hours)
        return sum(n for at, good, n in hits if good is ok and at > since)

    if total(False, 2) > total(True, 2) or (total(False, 24) and not total(True, 24)):
        return "unavailable", "failing"
    return ("working", None) if total(True, 24) else ("untried", None)


async def _service() -> dict[str, Any]:
    url = get_settings().tools_url
    if not url:
        return {"remote": False, "ok": True, "served": None, "latency_ms": 0}
    began = time.monotonic()
    try:
        async with await _client(url, 15) as client:
            listed = await client.list_tools()
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "tools service check failed", extra={"error_type": type(exc).__name__}
        )
        return {"remote": True, "ok": False, "served": [], "latency_ms": 0}
    return {
        "remote": True,
        "ok": True,
        "served": sorted(t.name for t in listed.tools),
        "latency_ms": int((time.monotonic() - began) * 1000),
    }


async def _client(url: str, timeout: float) -> Client:
    http = http_client(await auth_headers(url.removesuffix("/mcp")), timeout)
    # pinned to the modern protocol: one request per call, no discovery round trip
    return Client(
        streamable_http_client(url, http_client=http), mode=LATEST_MODERN_VERSION
    )


def http_client(headers: dict[str, str], timeout: float) -> httpx2.AsyncClient:
    """Tests replace this to reach the server in-process."""
    return httpx2.AsyncClient(headers=headers, timeout=timeout)


async def auth_headers(base_url: str) -> dict[str, str]:
    """How this service proves itself to a private service of ours (tools, rag): the shared
    ``SERVICE_TOKEN`` when set (any host, ADR 0097), else on Cloud Run (https) a Google ID token."""
    token = get_settings().service_token
    if not token:
        if not base_url.startswith("https://"):
            return {}
        token = await _id_token(base_url)
    return {"Authorization": f"Bearer {token}"}


async def _id_token(audience: str) -> str:
    """A Google ID token of this service's account."""
    kept = _tokens.get(audience)
    if kept and time.monotonic() - kept[1] < _TOKEN_TTL_S:
        return kept[0]
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    token: str = await anyio.to_thread.run_sync(
        lambda: id_token.fetch_id_token(Request(), audience)
    )
    _tokens[audience] = (token, time.monotonic())
    return token
