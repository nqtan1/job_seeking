"""MCP servers of an org and the health of its outside tools (``tool_checks``, kept 7 days).
Both tables have row-level security: every function binds the org first (it holds across
commits)."""

import time
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core import secrets as sealed
from recruitai.core.authority import tool_level
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError, Conflict, NotFound
from recruitai.core.export import rows_as_dicts
from recruitai.core.tenancy import OrgContext
from recruitai.modules.agents.connections import google, mcp, signin
from recruitai.modules.agents.connections import repository as repo
from recruitai.modules.agents.connections.models import McpServer, ToolCheck

MAX_SERVERS = 10
FULL = "You have added the most MCP servers allowed."
CLAIM = "Read-only by the server's own claim. "
GOOGLE = "google"  # the tool id the Google connection's checks are kept under


async def list_servers(db: AsyncSession, *, org_id: UUID) -> list[McpServer]:
    await bind_org(db, org_id)
    return await repo.servers(db, org_id=org_id)


def _record(
    db: AsyncSession, org_id: UUID, tool_ids: list[str], reason: str, began: float
) -> None:
    ms = int((time.monotonic() - began) * 1000)
    for tool_id in tool_ids:
        db.add(
            ToolCheck(
                org_id=org_id,
                tool_id=tool_id,
                ok=reason == "ok",
                reason=reason,
                latency_ms=ms,
            )
        )


async def add_server(
    db: AsyncSession,
    *,
    org_id: UUID,
    url: str,
    name: str,
    token: str | None,
    kept: str | None = None,
) -> dict[str, Any]:
    """Check the address, ask the server for its tools (one call, within the time limit), then
    keep it with its token sealed (``kept``: what to seal instead, for a sign-in). A server that
    does not answer is not added."""
    mcp.allowed_url(url)
    await bind_org(db, org_id)
    if await repo.count_servers(db, org_id=org_id) >= MAX_SERVERS:
        raise Conflict(FULL)
    await db.commit()  # nothing held open across the network
    began = time.monotonic()
    # the owner sees this list now: what is in it is approved
    tools = [{**t, "approved": True} for t in await mcp.list_tools(url, token)]
    server = McpServer(org_id=org_id, name=name, url=url, tools=tools)
    db.add(server)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise Conflict("This MCP server is already added.") from None
    if await repo.count_servers(db, org_id=org_id) > MAX_SERVERS:  # a racing add won
        await db.rollback()
        raise Conflict(FULL)
    if token:
        await sealed.seal(db, org_id, mcp.secret_name(server.id), kept or token)
    _record(db, org_id, [t.id for t in mcp.as_tools(server)], "ok", began)
    out = view(server)
    await db.commit()
    return out


async def signed_in(
    db: AsyncSession, ctx: OrgContext, *, code: str, state: str, issuer: str | None
) -> dict[str, Any]:
    """The person came back from a service's sign-in: keep it, or renew the one already there."""
    service, kept = await signin.finish(
        db, ctx, code=code, state=state, issuer=issuer, now=datetime.now(UTC)
    )
    rows = await list_servers(db, org_id=ctx.org_id)
    row = next((s for s in rows if s.url == service.url), None)
    if row is None:
        return await add_server(
            db,
            org_id=ctx.org_id,
            url=service.url,
            name=service.name,
            token=signin.access(kept),
            kept=kept,
        )
    server_id = row.id
    await sealed.seal(db, ctx.org_id, mcp.secret_name(server_id), kept)
    await db.commit()
    known = [t.id for t in mcp.as_tools(row)]
    await _check_server(db, ctx.org_id, server_id, service.url, known)
    fresh = await repo.server(db, org_id=ctx.org_id, server_id=server_id)
    if fresh is None:
        raise NotFound("Not found.")
    out = view(fresh)
    await db.commit()
    return out


async def remove_server(db: AsyncSession, *, org_id: UUID, server_id: UUID) -> None:
    await bind_org(db, org_id)
    if not await repo.delete_server(db, org_id=org_id, server_id=server_id):
        raise NotFound("Not found.")
    await sealed.forget(db, org_id, mcp.secret_name(server_id))
    await db.commit()


async def _check_server(
    db: AsyncSession, org_id: UUID, server_id: UUID, url: str, known: list[str]
) -> None:
    began = time.monotonic()
    try:
        token = await signin.bearer(db, org_id, server_id, url)
        await db.commit()  # nothing held open across the network
        tools = await mcp.list_tools(url, token)
    except mcp.McpFailed as exc:
        _record(db, org_id, known, exc.reason, began)
        return
    row = await repo.server(db, org_id=org_id, server_id=server_id)
    if row is not None:  # not removed meanwhile
        row.tools = mcp.keep_approvals(row.tools, tools)
        _record(db, org_id, [t.id for t in mcp.as_tools(row)], "ok", began)


async def check_org(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> None:
    """One health row per outside tool of the org (its MCP servers' read-only tools, and the
    person's Google connection if they made one). Safe to run twice: it only adds rows."""
    await bind_org(db, org_id)
    targets = [
        (s.id, s.url, [t.id for t in mcp.as_tools(s)])
        for s in await repo.servers(db, org_id=org_id)
    ]
    for server_id, url, known in targets:
        await _check_server(db, org_id, server_id, url, known)
        await db.commit()
    if await repo.get(db, org_id=org_id, user_id=user_id, provider="google"):
        began = time.monotonic()
        try:
            await google.access_token(db, org_id=org_id, user_id=user_id)
            reason = "ok"
        except google.NotConnected:
            reason = "not_connected"
        except AppError:
            reason = "upstream_down"
        _record(db, org_id, [GOOGLE], reason, began)
    await db.commit()


async def approve_tool(
    db: AsyncSession, *, org_id: UUID, server_id: UUID, name: str
) -> dict[str, Any]:
    """The owner lets a tool that appeared after they added the server be used."""
    await bind_org(db, org_id)
    row = await repo.server(db, org_id=org_id, server_id=server_id)
    if row is None or name not in {t["name"] for t in row.tools}:
        raise NotFound("Not found.")
    row.tools = [
        {**t, "approved": t["approved"] or t["name"] == name} for t in row.tools
    ]
    out = view(row)
    await db.commit()
    return out


async def latest_checks(db: AsyncSession, *, org_id: UUID) -> list[ToolCheck]:
    await bind_org(db, org_id)
    return await repo.latest_checks(db, org_id=org_id)


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, object]]]:
    """Privacy export: the servers (their tokens are only named in ``secrets``) and the checks."""
    await bind_org(db, org_id)
    return {
        "mcp_servers": rows_as_dicts(await repo.servers(db, org_id=org_id)),
        "tool_checks": rows_as_dicts(await repo.checks_for_org(db, org_id=org_id)),
    }


async def sweep_checks(db: AsyncSession, *, cutoff: datetime) -> int:
    """Retention (7 days), across every org: the caller bypasses row-level security and
    commits."""
    return await repo.delete_checks_older_than(db, cutoff=cutoff)


def view(server: McpServer) -> dict[str, Any]:
    """What the Tools page shows: every tool the server listed, and its level when usable
    (computed by ``tool_level``, never stored)."""
    levels = {t.id: tool_level(t) for t in mcp.as_tools(server)}
    tools = []
    for t in server.tools:
        tid = mcp.tool_id(server.id, t["name"])
        tools.append(
            {
                "id": tid,
                "name": t["name"],
                "description": (CLAIM if t["read_only"] else "") + t["description"],
                "read_only": t["read_only"],
                "approved": t.get("approved") is True,
                "level": levels.get(tid),
            }
        )
    return {"id": server.id, "name": server.name, "url": server.url, "tools": tools}
