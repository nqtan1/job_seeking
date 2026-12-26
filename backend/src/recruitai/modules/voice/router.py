"""HTTP only (ADR 0091). Sound comes in and goes out; none of it is stored or logged."""

import logging
from collections.abc import AsyncGenerator
from contextlib import aclosing
from typing import Annotated

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.background import BackgroundTask

from recruitai.ai.dependencies import get_speech
from recruitai.ai.speech import Speech
from recruitai.config import Settings, get_settings
from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    Unauthorized,
    UpstreamUnavailable,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import rate_limit
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.voice import service
from recruitai.modules.voice.schemas import SpeechIn, TranscriptOut

logger = logging.getLogger(__name__)


def require_enabled(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    if not settings.voice_enabled:
        raise NotFound("Not found.")


router = APIRouter(
    prefix="/api/v1/voice", tags=["voice"], dependencies=[Depends(require_enabled)]
)
SOUND = "audio/l16;rate=24000;channels=1"
ERRORS = problem_responses(
    Unauthorized, NotFound, ValidationFailed, UpstreamUnavailable
)


@router.post(
    "/transcripts",
    operation_id="transcribe_voice",
    response_model=TranscriptOut,
    dependencies=[
        Depends(verify_app_check),
        Depends(rate_limit("voice_listen", limit=20)),
    ],
    responses=ERRORS,
)
async def transcribe(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    speech: Annotated[Speech, Depends(get_speech)],
    file: Annotated[UploadFile, File()],
) -> TranscriptOut:
    """What a short recording says (WAV, 16 kHz, mono, 16 bit, two minutes at most). The sound is not kept."""
    # at most one byte over the limit: a huge upload is refused without being read into memory
    data = await file.read(service.MAX_BYTES + 1)
    text = await service.transcribe(
        db, speech, org_id=ctx.org_id, language=ctx.language, data=data
    )
    return TranscriptOut(text=text)


async def _play(first: bytes, sound: AsyncGenerator[bytes]) -> AsyncGenerator[bytes]:
    async with aclosing(sound):
        yield first
        try:
            async for chunk in sound:
                yield chunk
        except Exception as exc:  # noqa: BLE001  (the answer has started: it can only end here)
            logger.error(
                "voice stream failed", extra={"error_type": type(exc).__name__}
            )


async def _close(sound: AsyncGenerator[bytes]) -> None:
    # a real coroutine function: Starlette would run ``sound.aclose`` itself in a thread, unawaited
    await sound.aclose()


@router.post(
    "/speech",
    operation_id="speak_text",
    response_class=StreamingResponse,
    dependencies=[
        Depends(verify_app_check),
        Depends(rate_limit("voice_speak", limit=60)),
    ],
    responses={
        **ERRORS,
        200: {
            "description": "Raw sound as it is made: 16-bit little-endian PCM, 24 kHz, mono.",
            "content": {SOUND: {}},
        },
    },
)
async def speak(
    body: SpeechIn,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    speech: Annotated[Speech, Depends(get_speech)],
) -> StreamingResponse:
    """Say a short text aloud, in the language it is written in."""
    # refusals and first-call errors raise here: problem+json
    first, sound = await service.speak(speech, body.text)
    return StreamingResponse(
        _play(first, sound),
        media_type=SOUND,
        headers={"Cache-Control": "no-store"},
        # a client that leaves does not close the body: this finishes the call's usage row
        background=BackgroundTask(_close, sound),
    )
