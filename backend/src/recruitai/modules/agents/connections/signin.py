"""Sign in with an outside service of the catalogue (OAuth 2.1, authorization code + PKCE, public
client; ADR 0087). Same protections as the Google connection: the ``state`` is random, kept hashed,
bound to the signed-in person who started, valid 10 minutes and used once. The tokens are sealed.

We register ourselves with the service at each sign-in (RFC 7591).
ponytail: MCP is replacing that by client metadata documents; switch when a service refuses it."""

import base64
import hashlib
import hmac
import json
import logging
import secrets
import time
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlencode
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import get_settings
from recruitai.core import secrets as sealed
from recruitai.core.errors import AppError, NotFound
from recruitai.core.tenancy import OrgContext
from recruitai.modules.agents.connections import catalog, mcp

logger = logging.getLogger(__name__)
RETURN_PATH = "/connections/app"  # the web page the service sends the person back to
STATE_VALID = timedelta(minutes=10)
EARLY = 60  # seconds before its end at which an access token is renewed


class LinkExpired(AppError):
    status_code = 400
    code = "expired"
    default_detail = "This sign-in link is no longer valid. Start again."


def http_client() -> httpx.AsyncClient:
    """The catalogue's fixed addresses only; tests swap in a fake transport."""
    return httpx.AsyncClient(timeout=10)


def _pending(user_id: UUID) -> str:
    return f"signin.{user_id}.pending"


def _hash(state: str) -> str:
    return hashlib.sha256(state.encode()).hexdigest()


def _redirect_uri() -> str:
    return get_settings().app_base_url.rstrip("/") + RETURN_PATH


def service_of(service_id: str) -> tuple[catalog.Service, catalog.SignIn]:
    service = catalog.by_id(service_id)
    if (
        service is None
        or service.sign_in is None
        or not get_settings().mcp_catalog_enabled
    ):
        raise NotFound("Not found.")
    return service, service.sign_in


async def _post(url: str, **body: Any) -> dict[str, Any]:
    """One call to a service's fixed address. ``not_connected`` = it refused the grant."""
    try:
        async with http_client() as http:
            answer = await http.post(url, **body)
        data = answer.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("sign-in call failed", extra={"error_type": type(exc).__name__})
        raise mcp.McpFailed("upstream_down") from None
    if not isinstance(data, dict):
        raise mcp.McpFailed("upstream_down")
    if answer.status_code == 400 and data.get("error") == "invalid_grant":
        raise mcp.McpFailed("not_connected")
    if not answer.is_success:
        logger.warning("sign-in refused", extra={"status": answer.status_code})
        raise mcp.McpFailed("upstream_down")
    return data


async def _says_issuer(issuer: str) -> bool:
    """Whether the service's metadata promises ``iss`` with its answer (RFC 9207)."""
    url = f"{issuer}/.well-known/oauth-authorization-server"
    try:
        async with http_client() as http:
            answer = await http.get(url)
        if answer.status_code == 404:  # no metadata, so no promise
            return False
        data = answer.raise_for_status().json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("sign-in call failed", extra={"error_type": type(exc).__name__})
        raise mcp.McpFailed("upstream_down") from None
    key = "authorization_response_iss_parameter_supported"
    return isinstance(data, dict) and data.get(key) is True


async def start(
    db: AsyncSession, ctx: OrgContext, *, service_id: str, now: datetime
) -> tuple[str, datetime]:
    """The address to send the person to, and until when it works. A newer start replaces it."""
    service, oauth = service_of(service_id)
    registered = await _post(
        oauth.register,
        json={
            "client_name": get_settings().app_name,
            "application_type": "web",
            "redirect_uris": [_redirect_uri()],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        },
    )
    client_id = registered.get("client_id")
    if not isinstance(client_id, str) or not client_id:
        raise mcp.McpFailed("upstream_down")
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
    until = now + STATE_VALID
    pending = {
        "service": service.id,
        "state": _hash(state),
        "until": until.timestamp(),
        "verifier": verifier,
        "client_id": client_id,
    }
    await sealed.seal(db, ctx.org_id, _pending(ctx.user_id), json.dumps(pending))
    await db.commit()
    digest = hashlib.sha256(verifier.encode()).digest()
    query = {
        "client_id": client_id,
        "redirect_uri": _redirect_uri(),
        "response_type": "code",
        "state": state,
        "code_challenge": base64.urlsafe_b64encode(digest).decode().rstrip("="),
        "code_challenge_method": "S256",
        "resource": service.url,
    }
    if oauth.scope:
        query["scope"] = oauth.scope
    return f"{oauth.authorize}?{urlencode(query)}", until


def _kept(client_id: str, tokens: dict[str, Any], refresh: str | None = None) -> str:
    """What is sealed of a token answer. A service that sends no new refresh token keeps the old."""
    access, new = tokens.get("access_token"), tokens.get("refresh_token")
    if not isinstance(access, str) or not access:
        raise mcp.McpFailed("upstream_down")
    lasts = tokens.get("expires_in")
    return json.dumps(
        {
            "client_id": client_id,
            "access": access,
            "refresh": new if isinstance(new, str) and new else refresh,
            "until": time.time() + lasts if isinstance(lasts, int | float) else None,
        }
    )


async def finish(
    db: AsyncSession,
    ctx: OrgContext,
    *,
    code: str,
    state: str,
    issuer: str | None,
    now: datetime,
) -> tuple[catalog.Service, str]:
    """The service's answer, posted by the person who started: the service and the tokens to seal."""
    try:
        opened = await sealed.open_(db, ctx.org_id, _pending(ctx.user_id))
    except sealed.SecretNotSet:
        raise LinkExpired() from None
    pending = json.loads(opened)
    if not hmac.compare_digest(pending["state"], _hash(state)):
        raise LinkExpired()
    await sealed.forget(db, ctx.org_id, _pending(ctx.user_id))  # it works once
    await db.commit()
    service, oauth = service_of(pending["service"])
    if pending["until"] <= now.timestamp() or issuer not in (None, oauth.issuer):
        raise LinkExpired()
    if issuer is None and await _says_issuer(oauth.issuer):
        raise LinkExpired()
    tokens = await _post(
        oauth.token,
        data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": _redirect_uri(),
            "client_id": pending["client_id"],
            "code_verifier": pending["verifier"],
            "resource": service.url,
        },
    )
    return service, _kept(pending["client_id"], tokens)


def access(kept: str) -> str:
    return str(json.loads(kept)["access"])


async def bearer(
    db: AsyncSession, org_id: UUID, server_id: UUID, url: str
) -> str | None:
    """The token to send to a server: the one the person typed, or the sign-in's, renewed when it
    is about to end. Commits: nothing is held open across the network."""
    name = mcp.secret_name(server_id)
    if name not in await sealed.names(db, org_id, "mcp."):
        return None
    kept = await sealed.open_(db, org_id, name)
    service = catalog.by_url(url)
    if service is None or service.sign_in is None or not kept.startswith("{"):
        return kept
    now = json.loads(kept)
    if now["until"] is None or now["until"] - EARLY > time.time():
        return access(kept)
    if not now["refresh"]:
        raise mcp.McpFailed("not_connected")
    await db.commit()
    form = {
        "grant_type": "refresh_token",
        "refresh_token": now["refresh"],
        "client_id": now["client_id"],
        "resource": url,
    }
    try:
        tokens = await _post(service.sign_in.token, data=form)
    except mcp.McpFailed as exc:
        # two calls at once: the other one may have used this refresh token and sealed the next
        newer = await sealed.open_(db, org_id, name)
        if exc.reason != "not_connected" or newer == kept:
            raise
        return access(newer)
    renewed = _kept(now["client_id"], tokens, now["refresh"])
    await sealed.seal(db, org_id, name, renewed)
    await db.commit()
    return access(renewed)
