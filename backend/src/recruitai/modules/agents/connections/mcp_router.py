"""HTTP for a person's own MCP servers and the health of their outside tools (included by the
connections router, so under ``/api/v1/connections``)."""

from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.auth import require_recent_auth
from recruitai.core.db import get_db
from recruitai.core.errors import (
    Conflict,
    Forbidden,
    NotFound,
    Unauthorized,
    problem_responses,
)
from recruitai.core.ratelimit import rate_limit
from recruitai.core.tasks import enqueue
from recruitai.core.tenancy import OrgContext, get_org_context, require_role
from recruitai.modules.agents.connections import catalog, servers, signin
from recruitai.modules.agents.connections.mcp import McpFailed

router = APIRouter()
Owner = Annotated[OrgContext, Depends(require_role("owner"))]
Db = Annotated[AsyncSession, Depends(get_db)]
CHECK_TASK = "agents:check_tools"


class McpToolOut(BaseModel):
    id: str
    name: str
    description: str  # the server's own words, clipped: show as plain text
    # the server's own claim that the tool only reads (we cannot check it); only those can be used
    read_only: bool
    approved: bool  # false: it appeared after you added the server and waits for you
    level: int | None  # 1 (research) when usable, None when it cannot be used


class McpServerOut(BaseModel):
    id: UUID
    name: str
    url: str
    tools: list[McpToolOut]


class McpServerIn(BaseModel):
    url: str = Field(min_length=9, max_length=500)
    name: str = Field(min_length=1, max_length=80)
    token: str | None = Field(None, max_length=4096)  # sent as a bearer token; sealed


class ToolCheckOut(BaseModel):
    tool_id: str
    ok: bool
    reason: str  # ok | timeout | too_large | unsafe_url | upstream_down | not_connected
    latency_ms: int
    at: datetime


class ToolChecksOut(BaseModel):
    items: list[ToolCheckOut]


class TaskOut(BaseModel):
    task_id: UUID


@router.get(
    "/mcp-servers",
    response_model=list[McpServerOut],
    responses=problem_responses(Unauthorized, NotFound),
)
async def list_mcp_servers(
    ctx: Annotated[OrgContext, Depends(get_org_context)], db: Db
) -> list[McpServerOut]:
    """Your MCP servers and the tools each one offers."""
    return [
        McpServerOut.model_validate(servers.view(s))
        for s in await servers.list_servers(db, org_id=ctx.org_id)
    ]


@router.post(
    "/mcp-servers",
    status_code=201,
    response_model=McpServerOut,
    dependencies=[
        Depends(rate_limit("mcp_servers", limit=10)),
        Depends(require_recent_auth),
    ],
    responses=problem_responses(Unauthorized, Forbidden, NotFound, Conflict, McpFailed),
)
async def add_mcp_server(body: McpServerIn, ctx: Owner, db: Db) -> McpServerOut:
    """Add an MCP server by its https address (only hosts the platform allows). It is asked for
    its tools at once; only those it marks as read-only can be used. Needs a recent sign-in.
    Refused with ``unsafe_url``, ``timeout``, ``too_large`` or ``upstream_down``."""
    added = await servers.add_server(
        db,
        org_id=ctx.org_id,
        url=body.url.strip(),
        name=" ".join(body.name.split()),
        token=body.token or None,
    )
    return McpServerOut.model_validate(added)


class ServiceOut(BaseModel):
    id: str
    name: str
    url: str
    sign_in: bool  # false: nothing to sign in to, add it by its address


class SignInOut(BaseModel):
    url: str
    expires_at: datetime


class SignInAnswerIn(BaseModel):
    code: str = Field(min_length=1, max_length=4096)
    state: str = Field(min_length=1, max_length=256)
    iss: str | None = Field(None, max_length=200)


@router.get(
    "/services",
    response_model=list[ServiceOut],
    responses=problem_responses(Unauthorized, NotFound),
)
async def list_services(
    _: Annotated[OrgContext, Depends(get_org_context)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> list[ServiceOut]:
    """The checked outside services that connect with one click (none when switched off)."""
    return [
        ServiceOut(id=s.id, name=s.name, url=s.url, sign_in=s.sign_in is not None)
        for s in (catalog.SERVICES if settings.mcp_catalog_enabled else ())
    ]


@router.post(
    "/services/{service_id}/authorize",
    response_model=SignInOut,
    dependencies=[
        Depends(rate_limit("mcp_servers", limit=10)),
        Depends(require_recent_auth),
    ],
    responses=problem_responses(Unauthorized, Forbidden, NotFound, McpFailed),
)
async def authorize_service(service_id: str, ctx: Owner, db: Db) -> SignInOut:
    """Start signing in with a service: send the person to ``url``. It brings them back to the web
    app, which posts the answer to ``/services/callback``. Needs a recent sign-in. Valid 10 minutes."""
    url, until = await signin.start(
        db, ctx, service_id=service_id, now=datetime.now(UTC)
    )
    return SignInOut(url=url, expires_at=until)


@router.post(
    "/services/callback",
    response_model=McpServerOut,
    dependencies=[Depends(rate_limit("mcp_servers", limit=10))],
    responses=problem_responses(
        Unauthorized, Forbidden, NotFound, Conflict, McpFailed, signin.LinkExpired
    ),
)
async def service_callback(body: SignInAnswerIn, ctx: Owner, db: Db) -> McpServerOut:
    """Finish signing in, only for the person who started, once, within 10 minutes. The service is
    then one of your MCP servers."""
    return McpServerOut.model_validate(
        await servers.signed_in(
            db, ctx, code=body.code, state=body.state, issuer=body.iss
        )
    )


@router.delete(
    "/mcp-servers/{server_id}",
    status_code=204,
    responses=problem_responses(Unauthorized, Forbidden, NotFound),
)
async def remove_mcp_server(server_id: UUID, ctx: Owner, db: Db) -> Response:
    """Remove an MCP server and forget its token."""
    await servers.remove_server(db, org_id=ctx.org_id, server_id=server_id)
    return Response(status_code=204)


@router.post(
    "/mcp-servers/{server_id}/tools/{name}/approve",
    response_model=McpServerOut,
    dependencies=[
        Depends(rate_limit("mcp_servers", limit=30)),
        Depends(require_recent_auth),
    ],
    responses=problem_responses(Unauthorized, Forbidden, NotFound),
)
async def approve_mcp_tool(
    server_id: UUID, name: str, ctx: Owner, db: Db
) -> McpServerOut:
    """Let agents use a tool the server started offering after you added it. Its "read-only"
    is still only the server's claim."""
    return McpServerOut.model_validate(
        await servers.approve_tool(
            db, org_id=ctx.org_id, server_id=server_id, name=name
        )
    )


@router.get(
    "/checks",
    response_model=ToolChecksOut,
    responses=problem_responses(Unauthorized, NotFound),
)
async def tool_checks(
    ctx: Annotated[OrgContext, Depends(get_org_context)], db: Db
) -> ToolChecksOut:
    """The newest health check of each of your outside tools (kept 7 days)."""
    rows = await servers.latest_checks(db, org_id=ctx.org_id)
    return ToolChecksOut(
        items=[
            ToolCheckOut(
                tool_id=r.tool_id,
                ok=r.ok,
                reason=r.reason,
                latency_ms=r.latency_ms,
                at=r.at,
            )
            for r in rows
        ]
    )


@router.post(
    "/checks",
    status_code=202,
    response_model=TaskOut,
    dependencies=[Depends(rate_limit("tool_checks", limit=6))],
    responses=problem_responses(Unauthorized, NotFound),
)
async def run_tool_checks(
    ctx: Annotated[OrgContext, Depends(get_org_context)], db: Db
) -> TaskOut:
    """Check your outside tools now, in the background; read the answer from ``GET /checks``."""
    task_id = await enqueue(
        db,
        task=CHECK_TASK,
        org_id=ctx.org_id,
        kind="agents.check_tools",
        task_kwargs={"org_id": str(ctx.org_id), "user_id": str(ctx.user_id)},
        lock=f"tool_checks:{ctx.org_id}",
    )
    await db.commit()
    return TaskOut(task_id=task_id)
