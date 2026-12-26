"""HTTP for connections (ADR 0036). The web app asks "check" while the person is in Telegram, so
linking finishes in seconds; the worker polls too, for the case where the page was closed. Google
Calendar: authorize, then the web page Google returns to posts the answer back. MCP servers and
tool health live in ``mcp_router``, included here."""

from datetime import UTC, datetime
from typing import Annotated, Literal, cast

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
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import rate_limit
from recruitai.core.telegram import Telegram, get_telegram, own_telegram
from recruitai.core.tenancy import OrgContext, get_org_context, require_role
from recruitai.modules.agents.connections import google, service
from recruitai.modules.agents.connections.mcp_router import router as mcp_router
from recruitai.modules.agents.deps import require_enabled

router = APIRouter(
    prefix="/api/v1/connections",
    tags=["connections"],
    dependencies=[Depends(require_enabled)],
)
limit_connections = rate_limit("connections", limit=30)
Owner = Annotated[OrgContext, Depends(require_role("owner"))]


Reports = Literal["all", "problems", "none"]


class ConnectionOut(BaseModel):
    provider: str
    status: str  # pending | active | expired
    connected_at: datetime | None
    fix: str | None = None  # where to connect again when it no longer works
    # Telegram (ADR 0090): may the person chat with the Assistant there; which messages go there
    chat_enabled: bool = True
    reports: Reports = "all"


class TelegramPatch(BaseModel):
    chat_enabled: bool | None = None
    reports: Reports | None = None


class ConnectionsOut(BaseModel):
    items: list[ConnectionOut]
    telegram_available: bool  # the platform has a bot configured
    google_available: bool  # the platform has a Google OAuth client configured


class GoogleStartIn(BaseModel):
    calendar_id: str = Field("primary", min_length=1, max_length=255)


class GoogleAnswerIn(BaseModel):
    code: str = Field(min_length=1, max_length=2048)
    state: str = Field(min_length=1, max_length=256)


class KeysIn(BaseModel):
    """Keys typed in the app, by server-setting name; an empty string forgets one."""

    values: dict[str, str] = Field(max_length=len(service.OWN_KEYS))


class KeysOut(BaseModel):
    """Which keys the person saved: never a value."""

    saved: list[str]


class LinkOut(BaseModel):
    url: str
    expires_at: datetime


async def bot(
    settings: Annotated[Settings, Depends(get_settings)],
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Telegram | None:
    """The person's own bot when they saved one, else the platform's."""
    return await own_telegram(db, ctx.org_id) or get_telegram(settings)


async def _all(
    db: AsyncSession, ctx: OrgContext, tg: Telegram | None
) -> ConnectionsOut:
    return ConnectionsOut(
        items=[
            ConnectionOut(
                provider=c.provider,
                status=c.status,
                connected_at=c.connected_at,
                fix=google.FIX
                if (c.provider, c.status) == ("google", "expired")
                else None,
                chat_enabled=c.chat_enabled,
                reports=cast(Reports, c.reports),
            )
            for c in await service.list_connections(db, ctx)
        ],
        telegram_available=tg is not None,
        google_available=await google.available(db, ctx.org_id),
    )


@router.get(
    "",
    response_model=ConnectionsOut,
    responses=problem_responses(Unauthorized, NotFound),
)
async def list_connections(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    tg: Annotated[Telegram | None, Depends(bot)],
) -> ConnectionsOut:
    return await _all(db, ctx, tg)


@router.post(
    "/telegram/link",
    response_model=LinkOut,
    dependencies=[Depends(limit_connections)],
    responses=problem_responses(Unauthorized, NotFound, Conflict, service.NotAvailable),
)
async def link_telegram(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    tg: Annotated[Telegram | None, Depends(bot)],
) -> LinkOut:
    link = await service.start_telegram_link(db, ctx, tg, now=datetime.now(UTC))
    return LinkOut(url=link.url, expires_at=link.expires_at)


@router.post(
    "/telegram/check",
    response_model=ConnectionsOut,
    dependencies=[Depends(limit_connections)],
    responses=problem_responses(Unauthorized, NotFound),
)
async def check_telegram(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    tg: Annotated[Telegram | None, Depends(bot)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ConnectionsOut:
    """Look for the code the person just sent the bot (anyone's: the answer is only their own list)."""
    # the chief's worker listens to the platform's bot (ADR 0090): two readers would fight
    listened = settings.chief_enabled and not await own_telegram(db, ctx.org_id)
    if tg is not None and not listened:
        await service.poll_telegram(db, tg, now=datetime.now(UTC))
    return await _all(db, ctx, tg)


@router.patch(
    "/telegram",
    response_model=ConnectionsOut,
    dependencies=[Depends(limit_connections)],
    responses=problem_responses(Unauthorized, NotFound),
)
async def patch_telegram(
    body: TelegramPatch,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    tg: Annotated[Telegram | None, Depends(bot)],
) -> ConnectionsOut:
    """What the linked Telegram is used for: chatting with the Assistant, and which messages it gets
    (all, only problems and reviews, none)."""
    await service.set_telegram(db, ctx, changes=body.model_dump(exclude_none=True))
    return await _all(db, ctx, tg)


@router.delete(
    "/telegram",
    status_code=204,
    responses=problem_responses(Unauthorized, NotFound),
)
async def disconnect_telegram(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    await service.disconnect(db, ctx, "telegram")
    return Response(status_code=204)


@router.post(
    "/google/authorize",
    response_model=LinkOut,
    dependencies=[Depends(limit_connections), Depends(require_recent_auth)],
    responses=problem_responses(
        Unauthorized, Forbidden, NotFound, service.NotAvailable
    ),
)
async def authorize_google(
    body: GoogleStartIn,
    ctx: Owner,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> LinkOut:
    """Start connecting Google Calendar (events of one calendar only). Needs a recent sign-in.
    Send the person to ``url``; Google brings them back to the web app, which posts the answer to
    ``/google/callback``. Valid 10 minutes."""
    start = await google.start(
        db, ctx, calendar_id=body.calendar_id, now=datetime.now(UTC)
    )
    return LinkOut(url=start.url, expires_at=start.expires_at)


@router.post(
    "/google/callback",
    response_model=ConnectionsOut,
    dependencies=[Depends(limit_connections)],
    responses=problem_responses(
        Unauthorized, Forbidden, NotFound, google.LinkExpired, google.NotConnected
    ),
)
async def google_callback(
    body: GoogleAnswerIn,
    ctx: Owner,
    db: Annotated[AsyncSession, Depends(get_db)],
    tg: Annotated[Telegram | None, Depends(bot)],
) -> ConnectionsOut:
    """Finish connecting Google with the ``code`` and ``state`` Google sent back. Only the person
    who started it, once, within 10 minutes (``expired`` otherwise)."""
    await google.finish(
        db, ctx, code=body.code, state=body.state, now=datetime.now(UTC)
    )
    return await _all(db, ctx, tg)


@router.delete(
    "/google",
    status_code=204,
    responses=problem_responses(Unauthorized, Forbidden, NotFound),
)
async def disconnect_google(
    ctx: Owner, db: Annotated[AsyncSession, Depends(get_db)]
) -> Response:
    """Disconnect Google Calendar: the token is forgotten here and revoked at Google."""
    if not await google.disconnect(db, ctx):
        raise NotFound("Not found.")
    return Response(status_code=204)


@router.get("/keys", response_model=KeysOut, responses=problem_responses(Unauthorized))
async def my_keys(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> KeysOut:
    """Which of their own keys (Google, job search, e-mail) the person saved here."""
    return KeysOut(saved=await service.saved_keys(db, ctx))


@router.put(
    "/keys",
    response_model=KeysOut,
    dependencies=[Depends(limit_connections), Depends(require_recent_auth)],
    responses=problem_responses(Unauthorized, Forbidden, ValidationFailed),
)
async def save_keys(
    body: KeysIn, ctx: Owner, db: Annotated[AsyncSession, Depends(get_db)]
) -> KeysOut:
    """Save the person's own keys, sealed (write-only: they are never sent back). A tool then uses
    them instead of the server's. Needs a recent sign-in."""
    return KeysOut(saved=await service.save_keys(db, ctx, body.values))


router.include_router(mcp_router)
