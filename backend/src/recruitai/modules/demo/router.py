"""``POST /api/v1/demo/run``: the free try on the public page (ADR 0047). No user auth: App Check,
a global burst window and the demo's daily AI cap guard it; off = 404."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.dependencies import build_llm_gateway
from recruitai.ai.gateway import LLMGateway, QuotaExceeded
from recruitai.ai.overrides import effective_settings
from recruitai.config import Settings, get_settings
from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    RateLimited,
    Unauthorized,
    UpstreamUnavailable,
    problem_responses,
)
from recruitai.core.step_events import StepEvent
from recruitai.core.throttle import hit_shared
from recruitai.modules.demo import service

BURST_PER_MIN = 5  # all visitors together: no trusted client IP to key on


def _enabled(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    if not settings.demo_enabled:
        raise NotFound("Not found.")


async def _burst() -> None:
    if (wait := await hit_shared("demo", "all", limit=BURST_PER_MIN)) is not None:
        raise RateLimited(headers={"Retry-After": str(wait)})


async def get_demo_llm(
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> LLMGateway:
    """Billed to the system tenant with the demo cap as its daily quota, so ``reserve_call``
    refuses past the demo cap or the global cap, whichever comes first."""
    eff = await effective_settings(settings, db)
    return build_llm_gateway(
        eff.model_copy(update={"ai_daily_quota_per_user": eff.demo_daily_cap}),
        db,
        org_id=service.ORG_ID,
        user_id=service.USER_ID,
    )


class DemoIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class DemoOut(BaseModel):
    result: dict[str, Any]
    events: list[StepEvent]


class DemoStatusOut(BaseModel):
    enabled: bool  # the free try runs (else the page replays a recorded run)
    results: bool  # the Results library is on


# Public, no App Check, and answers when the demo is off: the landing page asks it first.
status_router = APIRouter(prefix="/api/v1/demo", tags=["demo"])


@status_router.get("/status", response_model=DemoStatusOut)
async def demo_status(
    settings: Annotated[Settings, Depends(get_settings)],
) -> DemoStatusOut:
    """Which public features are on, for the landing page. Flags only, no data."""
    return DemoStatusOut(
        enabled=settings.demo_enabled, results=settings.results_enabled
    )


router = APIRouter(
    prefix="/api/v1/demo",
    tags=["demo"],
    dependencies=[Depends(_enabled), Depends(verify_app_check), Depends(_burst)],
)


@router.post(
    "/run",
    response_model=DemoOut,
    responses=problem_responses(
        NotFound, Unauthorized, RateLimited, QuotaExceeded, UpstreamUnavailable
    ),
)
async def run(
    body: DemoIn,
    db: Annotated[AsyncSession, Depends(get_db)],
    llm: Annotated[LLMGateway, Depends(get_demo_llm)],
) -> DemoOut:
    """Runs the Job red-flag checker once on a job ad. Nothing is stored but AI-call metadata;
    over the day's cap it answers ``quota_exceeded``."""
    events: list[StepEvent] = []

    async def on_event(event: StepEvent) -> None:
        events.append(event)

    result = await service.run(db, llm, text=body.text, on_event=on_event)
    return DemoOut(result=result, events=events)
