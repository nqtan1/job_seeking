"""Google Calendar connection (OAuth 2.0, web server flow). One scope: calendar events, on one
calendar the person names (default their main one). The refresh token is sealed in ``secrets``;
an access token lives only in memory for one call.

The ``state`` is random, stored hashed on the person's own pending row for 10 minutes, and used
once: the answer is accepted only from the signed-in person who started it (the web page Google
sends them back to posts ``code`` and ``state`` with their token), so a link started by someone
else cannot attach another person's calendar. No client id configured = the feature is off."""

import asyncio
import base64
import hashlib
import hmac
import json
import logging
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote, urlencode
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import get_settings
from recruitai.core import inbox
from recruitai.core import secrets as sealed
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError, UpstreamUnavailable
from recruitai.core.tenancy import OrgContext
from recruitai.modules.agents.connections import repository as repo
from recruitai.modules.agents.connections.models import Connection
from recruitai.modules.agents.connections.service import NotAvailable

logger = logging.getLogger(__name__)

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
CALENDAR_API = "https://www.googleapis.com/calendar/v3"
SCOPE = "https://www.googleapis.com/auth/calendar.events"
RETURN_PATH = "/connections/google"  # the web page Google sends the person back to
FIX = "/tools?connect=google"  # where the person connects again
STATE_VALID = timedelta(minutes=10)


class NotConnected(AppError):
    """No working Google connection (never made, revoked, expired): connect again at ``FIX``."""

    status_code = 409
    code = "not_connected"
    default_detail = "Google Calendar is not connected. Connect it again in Tools."


class LinkExpired(AppError):
    status_code = 400
    code = "expired"
    default_detail = "This Google sign-in link is no longer valid. Start again."


class EventGone(AppError):
    status_code = 404
    code = "event_gone"
    default_detail = "That event no longer exists in the calendar."


class GoogleUnavailable(UpstreamUnavailable):
    code = "upstream_down"
    default_detail = "Google did not answer. Try again in a minute."


# the Settings a tool that acts on the person's calendar needs (``Tool.needs``): the authority gate
# reads them as "needs an active Google connection"
NEEDS = ("google_oauth_client_id", "google_oauth_client_secret")


async def available(db: AsyncSession, org_id: UUID) -> bool:
    """A Google OAuth client is there: the person's own (typed in the app) or the server's."""
    return await sealed.have_all(db, org_id, NEEDS, get_settings())


async def _client(db: AsyncSession, org_id: UUID) -> tuple[str, str]:
    s = get_settings()
    return (
        await sealed.own(
            db, org_id, "google_oauth_client_id", s.google_oauth_client_id
        ),
        await sealed.own(
            db, org_id, "google_oauth_client_secret", s.google_oauth_client_secret
        ),
    )


def _secret(user_id: UUID) -> str:
    return f"connection.google.{user_id}"


def _pending(user_id: UUID) -> str:
    return f"connection.google.{user_id}.pending"


def _hash(state: str) -> str:
    return hashlib.sha256(state.encode()).hexdigest()


def _redirect_uri() -> str:
    return get_settings().app_base_url.rstrip("/") + RETURN_PATH


def http_client() -> httpx.AsyncClient:
    """Google's fixed hosts only; tests swap in a fake transport."""
    return httpx.AsyncClient(timeout=10)


async def _token(
    db: AsyncSession, org_id: UUID, form: dict[str, str]
) -> dict[str, Any]:
    """One call to Google's token endpoint. Only a refused grant (``invalid_grant``: revoked,
    expired, a wrong code) is ``NotConnected``; anything else, our own client refused included,
    is ``GoogleUnavailable`` and keeps the person's token."""
    client_id, client_secret = await _client(db, org_id)
    form |= {"client_id": client_id, "client_secret": client_secret}
    try:
        async with http_client() as http:
            answer = await http.post(TOKEN_URL, data=form)
    except httpx.HTTPError as exc:
        logger.warning(
            "google token call failed", extra={"error_type": type(exc).__name__}
        )
        raise GoogleUnavailable() from None
    try:
        data = answer.json()
    except ValueError:
        data = None
    if not isinstance(data, dict):
        raise GoogleUnavailable()
    if answer.status_code == 400 and data.get("error") == "invalid_grant":
        raise NotConnected()
    if answer.status_code != 200:
        logger.warning("google token refused", extra={"status": answer.status_code})
        raise GoogleUnavailable()
    return data


@dataclass(frozen=True)
class Authorize:
    url: str
    expires_at: datetime


async def start(
    db: AsyncSession, ctx: OrgContext, *, calendar_id: str, now: datetime
) -> Authorize:
    """The address to send the person to. A connection already active stays so until the new
    answer arrives."""
    if not await available(db, ctx.org_id):
        raise NotAvailable()
    row = await repo.get(db, org_id=ctx.org_id, user_id=ctx.user_id, provider="google")
    if row is None:
        row = await repo.add(
            db, Connection(org_id=ctx.org_id, user_id=ctx.user_id, provider="google")
        )
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
    row.link_hash, row.link_expires_at = _hash(state), now + STATE_VALID
    # the PKCE verifier and the calendar wait sealed: an active connection keeps its calendar
    # until the new consent comes back
    pending = json.dumps({"verifier": verifier, "calendar_id": calendar_id})
    await sealed.seal(db, ctx.org_id, _pending(ctx.user_id), pending)
    await db.commit()
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
        .decode()
        .rstrip("=")
    )
    query = {
        "client_id": (await _client(db, ctx.org_id))[0],
        "redirect_uri": _redirect_uri(),
        "response_type": "code",
        "scope": SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return Authorize(f"{AUTH_URL}?{urlencode(query)}", now + STATE_VALID)


async def finish(
    db: AsyncSession, ctx: OrgContext, *, code: str, state: str, now: datetime
) -> None:
    """Google's answer, posted by the signed-in person: their own pending state, once."""
    row = await repo.get(db, org_id=ctx.org_id, user_id=ctx.user_id, provider="google")
    if (
        row is None
        or row.link_hash is None
        or row.link_expires_at is None
        or row.link_expires_at <= now
        or not hmac.compare_digest(row.link_hash, _hash(state))
    ):
        raise LinkExpired()
    row.link_hash = row.link_expires_at = None  # the state works once
    try:
        pending = json.loads(await sealed.open_(db, ctx.org_id, _pending(ctx.user_id)))
    except sealed.SecretNotSet:
        raise LinkExpired() from None
    await sealed.forget(db, ctx.org_id, _pending(ctx.user_id))
    await db.commit()
    tokens = await _token(
        db,
        ctx.org_id,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": _redirect_uri(),
            "code_verifier": pending["verifier"],
        },
    )
    refresh = tokens.get("refresh_token")
    if (
        not isinstance(refresh, str)
        or SCOPE not in str(tokens.get("scope", "")).split()
    ):
        raise NotConnected()  # the person unticked the calendar box, or no offline access
    await sealed.seal(db, ctx.org_id, _secret(ctx.user_id), refresh)
    row.status, row.connected_at = "active", now
    row.calendar_id = pending["calendar_id"]
    await db.commit()
    if isinstance(ends := tokens.get("refresh_token_expires_in"), int):
        # Google says beforehand that this link will not last (infra/README.md, "Connections")
        logger.warning("google_link_is_temporary", extra={"days": ends // 86400})


async def access_token(
    db: AsyncSession, *, org_id: UUID, user_id: UUID
) -> tuple[str, str]:
    """A fresh access token and the chosen calendar, already quoted for a Calendar API path, for
    one call. Google refusing the sealed refresh token (revoked, expired) marks the connection
    ``expired`` and is ``NotConnected``."""
    row = await repo.get(db, org_id=org_id, user_id=user_id, provider="google")
    if row is None or row.status != "active":
        raise NotConnected()
    try:
        refresh = await sealed.open_(db, org_id, _secret(user_id))
    except sealed.SecretNotSet:
        raise NotConnected() from None
    try:
        tokens = await _token(
            db, org_id, {"grant_type": "refresh_token", "refresh_token": refresh}
        )
    except NotConnected:
        if await repo.expire(db, row):
            await sealed.forget(db, org_id, _secret(user_id))
            age = datetime.now(UTC) - row.connected_at if row.connected_at else None
            # 7 days on the dot = the OAuth app is in "Testing" (infra/README.md, "Connections")
            logger.warning(
                "google_connection_lost", extra={"age_days": age.days if age else None}
            )
            await inbox.post(
                db, org_id=org_id, user_id=user_id, kind="connection_lost", params={},
                link=FIX,
            )  # fmt: skip
        await db.commit()
        raise
    access = tokens.get("access_token")
    if not isinstance(access, str) or not access:
        raise GoogleUnavailable()
    return access, quote(row.calendar_id or "primary", safe="")


async def check_all(db: AsyncSession) -> int:
    """Try every link once, so a dead one is told in the morning and not when an answer needs it;
    how many were lost. Google not answering changes nothing."""
    lost = 0
    for org_id, user_id in await repo.active_users(db, provider="google"):
        try:
            await access_token(db, org_id=org_id, user_id=user_id)
        except NotConnected:
            lost += 1
        except Exception as exc:  # noqa: BLE001  (one person never stops the others)
            logger.warning(
                "google check failed", extra={"error_type": type(exc).__name__}
            )
        await (
            db.rollback()
        )  # nothing of ours is pending: a lost link is committed already
    return lost


async def link_status(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> str | None:
    """``active``, ``expired``, ``pending``, or None: never connected."""
    row = await repo.get(db, org_id=org_id, user_id=user_id, provider="google")
    return row.status if row else None


async def calendar_id(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> str | None:
    """The calendar of an active connection (consent given with the calendar scope, which
    ``finish`` checks, and its token not refused since: ``access_token`` marks it ``expired``);
    None without one."""
    row = await repo.get(db, org_id=org_id, user_id=user_id, provider="google")
    if row is None or row.status != "active":
        return None
    return row.calendar_id or "primary"


async def calendar_call(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    path: str,
    body: dict[str, Any] | None = None,
    params: dict[str, str] | None = None,
    method: str | None = None,
) -> dict[str, Any] | None:
    """One call to the Calendar API as the person (a POST with ``body``, a GET without, or the
    ``method`` given: PATCH, DELETE; a missing event raises ``EventGone``);
    ``{calendar}`` in ``path`` becomes their calendar. None: Google answered 409 (an event with
    the id asked for already exists). Nothing else of Google's answers is logged but the status."""
    access, calendar = await access_token(db, org_id=org_id, user_id=user_id)
    await db.commit()  # nothing held open while Google answers
    try:
        async with http_client() as http:
            answer = await http.request(
                method or ("GET" if body is None else "POST"),
                CALENDAR_API + path.format(calendar=calendar),
                json=body,
                params=params,
                headers={"Authorization": f"Bearer {access}"},
            )
    except httpx.HTTPError as exc:
        logger.warning(
            "google calendar call failed", extra={"error_type": type(exc).__name__}
        )
        raise GoogleUnavailable() from None
    if answer.status_code == 409:
        return None
    if answer.status_code in (404, 410) and method:
        raise EventGone()
    if answer.status_code == 204:  # a delete: Google answers with no body
        return {}
    try:
        data = answer.json()
    except ValueError:
        data = None
    if answer.status_code != 200 or not isinstance(data, dict):
        logger.warning("google calendar refused", extra={"status": answer.status_code})
        raise GoogleUnavailable()
    return data


async def calendar_patch_many(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, changes: dict[str, dict[str, Any]]
) -> int:
    """PATCH several events (Google's event id -> what changes), a few at a time with one token;
    how many Google accepted. One it refuses (gone, read-only) does not stop the others."""
    access, calendar = await access_token(db, org_id=org_id, user_id=user_id)
    await db.commit()  # nothing held open while Google answers
    few = asyncio.Semaphore(5)
    async with http_client() as http:

        async def patch(event_id: str, body: dict[str, Any]) -> int:
            async with few:
                try:
                    answer = await http.patch(
                        f"{CALENDAR_API}/calendars/{calendar}/events/{event_id}",
                        json=body,
                        headers={"Authorization": f"Bearer {access}"},
                    )
                except httpx.HTTPError:
                    return 0
                return answer.status_code

        statuses = await asyncio.gather(*(patch(i, b) for i, b in changes.items()))
    done = statuses.count(200)
    if done < len(statuses):
        logger.warning(
            "google calendar refused some changes",
            extra={"statuses": sorted(set(statuses)), "done": done},
        )
    return done


async def _revoke(db: AsyncSession, org_id: UUID, user_id: UUID) -> None:
    """Ask Google to revoke the person's refresh token (best effort, a failure is only logged)."""
    try:
        refresh: str | None = await sealed.open_(db, org_id, _secret(user_id))
    except sealed.SecretNotSet:
        refresh = None
    except sealed.SecretsUnavailable:
        refresh = (
            None  # still forgotten here; Google drops unused tokens after 6 months
        )
    if refresh:
        try:
            async with http_client() as http:
                await http.post(REVOKE_URL, data={"token": refresh})
        except httpx.HTTPError as exc:
            logger.warning(
                "google revoke failed", extra={"error_type": type(exc).__name__}
            )


async def revoke_all(db: AsyncSession, *, org_ids: list[UUID]) -> None:
    """Account deletion: revoke every Google connection of these orgs at Google before the rows
    (and the sealed tokens) go. Never blocks the deletion."""
    for org_id in org_ids:
        await bind_org(db, org_id)
        for row in await repo.all_for_org(db, org_id=org_id):
            if row.provider == "google":
                await _revoke(db, org_id, row.user_id)


async def disconnect(db: AsyncSession, ctx: OrgContext) -> bool:
    """Forget the connection and its token; ask Google to revoke it (best effort)."""
    await _revoke(db, ctx.org_id, ctx.user_id)
    await sealed.forget(db, ctx.org_id, _secret(ctx.user_id))
    await sealed.forget(db, ctx.org_id, _pending(ctx.user_id))
    gone = await repo.delete_for_user(
        db, org_id=ctx.org_id, user_id=ctx.user_id, provider="google"
    )
    await db.commit()
    return bool(gone)
