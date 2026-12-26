"""Voice (ADR 0091): check the recording, tell the listener the person's own names, clean the text."""

import asyncio
import io
import wave
from collections.abc import AsyncGenerator
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.speech import Speech
from recruitai.core.errors import ValidationFailed
from recruitai.core.language import Language
from recruitai.core.sensitive import hide
from recruitai.core.tools import one_line, visible
from recruitai.modules.coach.schemas import MAX_MESSAGE_CHARS
from recruitai.modules.jobs import service as jobs_service

RATE, WIDTH = 16_000, 2  # mono, 16 bit
MAX_SECONDS = 121  # two minutes, and one second for the recorder's rounding
MAX_BYTES = MAX_SECONDS * RATE * WIDTH + 4096  # the header and its extra blocks
JOBS_FOR_TERMS = 50  # a company each
TERM_CHARS = 80


def _too_long() -> ValidationFailed:
    return ValidationFailed(
        "A recording can be two minutes long at most.", code="voice_too_long"
    )


def _check_wav(data: bytes) -> None:
    if len(data) > MAX_BYTES:
        raise _too_long()
    invalid = ValidationFailed(
        "Send a WAV recording: 16 kHz, mono, 16 bit.", code="voice_invalid"
    )
    try:
        with wave.open(io.BytesIO(data)) as sound:
            shape = (sound.getnchannels(), sound.getframerate(), sound.getsampwidth())
            frames = sound.getnframes()
    except (wave.Error, EOFError, RuntimeError) as exc:
        raise invalid from exc
    if shape != (1, RATE, WIDTH) or not frames:
        raise invalid
    if frames > MAX_SECONDS * RATE:
        raise _too_long()


async def _terms(db: AsyncSession, *, org_id: UUID) -> list[str]:
    """Companies of the newest saved jobs: names a listener would otherwise guess. Not the titles:
    they are ordinary words, and fifty in French pull another language towards French."""
    jobs = await jobs_service.list_jobs(db, org_id=org_id, limit=JOBS_FOR_TERMS)
    names = (visible(one_line(job.company))[:TERM_CHARS] for job in jobs)
    return list(dict.fromkeys(n for n in names if n))


async def transcribe(
    db: AsyncSession, speech: Speech, *, org_id: UUID, language: Language, data: bytes
) -> str:
    await asyncio.to_thread(_check_wav, data)  # a hostile file can take half a second
    terms = await _terms(db, org_id=org_id)
    text = await speech.transcribe(data, terms=terms, language=language)
    return hide(text.replace("\x00", "").strip())[:MAX_MESSAGE_CHARS]


async def speak(speech: Speech, text: str) -> tuple[bytes, AsyncGenerator[bytes]]:
    """The first piece of sound, and the rest as it is made."""
    said = hide(text.replace("\x00", "").strip())  # as every other call (ADR 0092)
    if not said:
        raise ValidationFailed("There is nothing to say.")
    sound = speech.speak(said)
    return await anext(sound), sound
