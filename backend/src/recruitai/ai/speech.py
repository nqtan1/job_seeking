"""Ears and mouth (ADR 0091): a recording to text, a text to sound. Every call is counted in
``ai_calls`` like the gateway's; the sound and the words are never kept or logged.

The provider SDK is imported on the first call (see ``ai/dependencies.py``)."""

import array
import asyncio
import math
from collections.abc import AsyncGenerator
from contextlib import AbstractAsyncContextManager
from typing import TYPE_CHECKING, Protocol
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import provider_errors
from recruitai.ai.metering import Meter, estimate_tokens
from recruitai.ai.usage import LISTEN, SPEAK, tracked_call
from recruitai.config import Settings
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.language import Language

if TYPE_CHECKING:
    from google import genai

LISTEN_MODEL = "gemini-transcribe-1"
SPEAK_MODEL = "gemini-3.8-flash-lite-tts"
VOICE_NAME = "Kore"
# The languages a person may speak here, as the listener names them.
_SPOKEN: dict[Language, str] = {"en": "en-US", "fr": "fr-FR", "vi": "vi-VN"}
# Sound is 25 tokens a second: bytes per token of 16 kHz (in) and 24 kHz (out) 16-bit mono.
_HEARD_BYTES_PER_TOKEN = 1280
_SAID_BYTES_PER_TOKEN = 1920


class Speech(Protocol):
    async def transcribe(
        self, wav: bytes, *, terms: list[str], language: Language
    ) -> str:
        """What a WAV recording says, "" for silence, in the language it is said in. ``terms``:
        names it may hold. ``language``: the person's own, the likeliest of the app's three."""
        ...

    def speak(self, text: str) -> AsyncGenerator[bytes]:
        """``text`` said aloud, as PCM 16 bit, 24 kHz, mono, in the pieces it is made in."""
        ...


class GeminiSpeech:
    """Bound to one request's tenant, like ``GeminiGateway``."""

    def __init__(
        self,
        *,
        client: "genai.Client",
        settings: Settings,
        db: AsyncSession,
        org_id: UUID,
        user_id: UUID,
    ) -> None:
        self._client = client
        self._settings = settings
        self._db = db
        self._org_id = org_id
        self._user_id = user_id

    def _tracked(self, feature: str, model: str) -> AbstractAsyncContextManager[Meter]:
        return tracked_call(
            self._db,
            org_id=self._org_id,
            user_id=self._user_id,
            feature=feature,
            model=model,
            quota=self._settings.ai_daily_quota_per_user,  # voice has its own rules
        )

    async def transcribe(
        self, wav: bytes, *, terms: list[str], language: Language
    ) -> str:
        from google.genai import types

        from recruitai.ai import gemini

        model = self._settings.agent_model(LISTEN, LISTEN_MODEL)
        # Word for word: "SMART" writes the sentence again, and Vietnamese came back in French
        # (2026-12-26). The languages are hints, not a limit.
        likely = sorted(_SPOKEN, key=lambda known: known != language)
        options: dict[str, object] = {
            "mode": "VERBATIM",
            "languageCodes": [_SPOKEN[known] for known in likely],
        }
        if terms:
            options["customVocabulary"] = terms
        # this SDK has no field for it; per-call options are merged over the client's own
        config = types.GenerateContentConfig(
            http_options=types.HttpOptions(
                extra_body={"generationConfig": {"audioTranscriptionConfig": options}}
            )
        )
        sent: list[types.PartUnion] = [
            types.Part.from_bytes(data=wav, mime_type="audio/wav")
        ]
        async with self._tracked(f"{LISTEN}@1", model) as call:
            call.prompt_estimate = len(wav) // _HEARD_BYTES_PER_TOKEN
            with provider_errors(*gemini._SDK_ERRORS):
                response = await gemini.retrying(
                    self._settings,
                    lambda: self._client.aio.models.generate_content(
                        model=model,
                        contents=sent,
                        config=config,
                    ),
                )
            text = response.text or ""
            if response.usage_metadata is not None:
                gemini._count(call, response.usage_metadata)
            else:
                call.received(text)
            return text

    async def speak(self, text: str) -> AsyncGenerator[bytes]:
        from google.genai import types

        from recruitai.ai import gemini

        model = self._settings.agent_model(SPEAK, SPEAK_MODEL)
        timeout = self._settings.ai_call_timeout_s
        config = types.GenerateContentConfig(
            response_modalities=["AUDIO"],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(
                        voice_name=VOICE_NAME
                    )
                )
            ),
        )
        async with self._tracked(f"{SPEAK}@1", model) as call:
            asked, told, made = estimate_tokens(text), 0, 0
            call.prompt_estimate = asked
            with provider_errors(*gemini._SDK_ERRORS):
                chunks = await asyncio.wait_for(
                    self._client.aio.models.generate_content_stream(
                        model=model, contents=text, config=config
                    ),
                    timeout=timeout,
                )
                iterator = chunks.__aiter__()
                while True:
                    try:
                        chunk = await asyncio.wait_for(
                            iterator.__anext__(), timeout=timeout
                        )
                    except StopAsyncIteration:
                        break
                    if chunk.usage_metadata is not None:
                        billed, told, _ = gemini._counted(chunk.usage_metadata)
                        asked = billed or asked
                    sound = b"".join(
                        p.inline_data.data
                        for p in chunk.parts or []
                        if p.inline_data and p.inline_data.data
                    )
                    made += len(sound)
                    if chunk.usage_metadata is not None or sound:
                        # counted as it goes: a client that leaves early has still used it, and
                        # the provider's running total may lag behind the sound
                        call.count(
                            input=asked,
                            output=max(told, made // _SAID_BYTES_PER_TOKEN),
                        )
                    if sound:
                        yield sound
            if not made:
                raise UpstreamUnavailable(
                    "The AI provider returned no sound.", code="ai_response_invalid"
                )


def _tone() -> list[bytes]:
    """0.3 s of a quiet 440 Hz tone, in two pieces."""
    return [
        array.array(
            "h", (int(1000 * math.sin(2 * math.pi * 440 * n / 24_000)) for n in part)
        ).tobytes()
        for part in (range(3600), range(3600, 7200))
    ]


class FakeSpeech:
    """For tests: hears ``text``, says a quiet tone. No model, nothing counted."""

    def __init__(self, text: str = "") -> None:
        self.text = text

    async def transcribe(
        self, wav: bytes, *, terms: list[str], language: Language
    ) -> str:
        return self.text

    async def speak(self, text: str) -> AsyncGenerator[bytes]:
        for piece in _tone():
            yield piece
