"""Only the app's own service accounts may call: Cloud Run checks it first, and the Google ID token
is checked again here (the caller names the person, so a wrong invoker would open every library).
Off Google Cloud the callers send the shared ``SERVICE_TOKEN`` instead (ADR 0097)."""

import hmac
import time
from typing import Annotated, Any

import anyio.to_thread
from fastapi import Depends, Header, HTTPException

from rag.settings import Settings, get_settings

# ponytail: verified tokens kept until they expire, one dict per process; fine for two callers
_ok: dict[str, float] = {}


def _claims(token: str, audience: str) -> dict[str, Any] | None:
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    try:
        return dict(id_token.verify_oauth2_token(token, Request(), audience=audience))
    except ValueError:  # bad signature, audience or expiry
        return None


async def allowed(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str, Header()] = "",
) -> None:
    token = authorization.removeprefix("Bearer ").strip()
    if settings.service_token:
        if not hmac.compare_digest(token.encode(), settings.service_token.encode()):
            raise HTTPException(403)
        return
    if settings.audience is None:  # ENV=local only (Settings refuses it elsewhere)
        return
    now = time.time()
    if _ok.get(token, 0) > now:
        return
    claims = await anyio.to_thread.run_sync(_claims, token, settings.audience)
    emails = {e.strip() for e in settings.callers.split(",") if e.strip()}
    if (
        not claims
        or not claims.get("email_verified")
        or claims.get("email") not in emails
    ):
        raise HTTPException(403)
    for old in [t for t, expiry in _ok.items() if expiry <= now]:
        del _ok[old]
    _ok[token] = float(claims["exp"])
