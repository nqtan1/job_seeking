"""FastAPI provider for ``LLMGateway``. Bound to the request's tenant so quota and
``ai_calls`` attribution can't be forgotten by a caller. Tests override this dependency
with ``FakeLLMGateway``."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import TYPE_CHECKING, Annotated
from uuid import UUID

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import Lane, LLMGateway
from recruitai.ai.overrides import effective_settings
from recruitai.ai.routing import RoutingGateway
from recruitai.ai.speech import GeminiSpeech, Speech
from recruitai.config import Provider, Settings, get_settings
from recruitai.core.db import bind_org, get_db, new_session
from recruitai.core.tenancy import OrgContext, get_org_context

if TYPE_CHECKING:
    from google import genai
    from openai import AsyncOpenAI

# The provider SDKs (google-genai, openai) cost ~0.7 s of imports: they are loaded on the first
# model call, not at process start, so a cold API instance is ready sooner.


@lru_cache
def _gemini_client() -> "genai.Client":
    from recruitai.ai import gemini

    return gemini.build_client(get_settings())


@lru_cache
def _qwen_client() -> "AsyncOpenAI":
    from recruitai.ai import qwen

    return qwen.build_client(get_settings())


@lru_cache
def _qwen_vl_client() -> "AsyncOpenAI | None":
    from recruitai.ai import qwen

    return qwen.build_vl_client(get_settings())


def build_llm_gateway(
    settings: Settings, db: AsyncSession, *, org_id: UUID, user_id: UUID
) -> LLMGateway:
    """The tenant-bound gateway (quota and ``ai_calls`` attribution built in). A plain function,
    so worker tasks (the job radar) get the same guarantees as a request."""

    def build(settings: Settings, provider: Provider) -> LLMGateway:
        from recruitai.ai import gemini, qwen

        if provider == "qwen":
            return qwen.QwenGateway(
                client=_qwen_client(),
                vl_client=_qwen_vl_client(),
                settings=settings,
                db=db,
                org_id=org_id,
                user_id=user_id,
            )
        return gemini.GeminiGateway(
            client=_gemini_client(),
            settings=settings,
            db=db,
            org_id=org_id,
            user_id=user_id,
        )

    return RoutingGateway(settings, build)


async def get_llm_gateway(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> LLMGateway:
    """Built from the effective settings: ``config.yaml`` plus the admin's model overrides."""
    return build_llm_gateway(
        await effective_settings(settings, db),
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
    )


async def get_speech(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Speech:
    """Ears and mouth (ADR 0091), bound to the caller like the gateway."""
    return GeminiSpeech(
        client=_gemini_client(),
        settings=await effective_settings(settings, db),
        db=db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
    )


def get_lane(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Lane:
    """Opens a session of its own, bound to the caller's org, with a gateway on it: model calls that
    run at the same time cannot share the request's session (ADR 0070)."""

    @asynccontextmanager
    async def lane() -> AsyncIterator[tuple[AsyncSession, LLMGateway]]:
        async with new_session() as db:
            await bind_org(db, ctx.org_id)
            llm = build_llm_gateway(
                await effective_settings(settings, db),
                db,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
            )
            yield db, llm

    return lane
