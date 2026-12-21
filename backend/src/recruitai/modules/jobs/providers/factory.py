"""The one France Travail provider per process (it keeps the OAuth token in memory), shared by
the jobs router and the worker's radar task."""

from functools import lru_cache
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import get_settings
from recruitai.core import secrets as sealed
from recruitai.modules.jobs.providers.france_travail import FranceTravailProvider


@lru_cache
def france_travail_provider() -> FranceTravailProvider:
    s = get_settings()
    return FranceTravailProvider(
        httpx.AsyncClient(),
        client_id=s.france_travail_client_id,
        client_secret=s.france_travail_client_secret,
        base_url=s.france_travail_api_url,
    )


@lru_cache(maxsize=64)
def _own_provider(client_id: str, client_secret: str) -> FranceTravailProvider:
    return FranceTravailProvider(
        httpx.AsyncClient(),
        client_id=client_id,
        client_secret=client_secret,
        base_url=get_settings().france_travail_api_url,
    )


async def provider_for(db: AsyncSession, org_id: UUID) -> FranceTravailProvider:
    """The person's own France Travail keys (typed in the app) when they saved both, else the
    server's provider. Looked up through ``france_travail_provider`` so tests can replace it."""
    try:
        return _own_provider(
            await sealed.open_(db, org_id, sealed.own_name("france_travail_client_id")),
            await sealed.open_(
                db, org_id, sealed.own_name("france_travail_client_secret")
            ),
        )
    except sealed.SecretNotSet:
        return france_travail_provider()
