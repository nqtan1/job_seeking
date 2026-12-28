"""The one no-session endpoint of the radar module: the e-mailed "stop radars" link (ADR 0024).
Kept apart from ``router.py`` so everything in that file stays session-authenticated."""

from typing import Annotated

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.db import get_db
from recruitai.core.errors import ValidationFailed, problem_responses
from recruitai.core.throttle import limit_link
from recruitai.modules.radar import links, service

router = APIRouter(prefix="/api/public", tags=["radar"])


class LinkIn(BaseModel):
    token: str


class LinkInvalid(ValidationFailed):
    code = "link_invalid"
    default_detail = "This link is invalid or has expired."


@router.post(
    "/radar-link", status_code=204, responses=problem_responses(ValidationFailed)
)
async def radar_link(
    body: LinkIn,
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    """Withdraw radar consent from an e-mailed link. POST only (mail scanners prefetch GETs); the
    token is the only credential. The answer does not depend on whether the account exists."""
    claims = (
        links.verify(settings.radar_link_secret, body.token)
        if settings.radar_link_secret
        else None
    )
    if claims is None:
        # Rejected before the rate limit: junk costs one HMAC and counts for nobody.
        raise LinkInvalid()
    # bounds the database work a *valid* (replayed) link can cause
    limit_link("radar_link", str(claims.user_id))
    await service.apply_link(
        db, claims, policy_version=settings.radar_consent_policy_version
    )
    return Response(status_code=204)
