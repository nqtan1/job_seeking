"""``ai/speech.py`` against a stub client (ADR 0091): what is asked, what is counted."""

from unittest.mock import AsyncMock
from uuid import uuid4

import anyio
import pytest
from google.genai.errors import ClientError
from sqlalchemy import select

from recruitai.ai import overrides
from recruitai.ai.speech import GeminiSpeech
from recruitai.ai.usage import AiCall, tracked_call
from recruitai.core.auth import CurrentUser
from recruitai.core.errors import UpstreamUnavailable, ValidationFailed
from recruitai.core.tenancy import get_org_context
from recruitai.modules.voice.router import speak
from recruitai.modules.voice.schemas import SpeechIn
from tests.fixtures.speech import StubVoice, sound_chunk
from tests.unit.test_gemini_gateway import _settings


async def _speech(db, stub):
    user = CurrentUser(
        firebase_uid=f"uid-voice-{uuid4().hex[:8]}",
        email="voice@example.test",
        email_verified=True,
    )
    ctx = await get_org_context(user, db, x_org_id=None)
    org_id, user_id = ctx.org_id, ctx.user_id
    return GeminiSpeech(
        client=stub, settings=_settings(), db=db, org_id=org_id, user_id=user_id
    )


async def _rows(db):
    return list(
        await db.scalars(
            select(AiCall).order_by(AiCall.created_at, AiCall.id),
            execution_options={"populate_existing": True},
        )
    )


async def test_the_recording_goes_with_the_persons_words_and_silence_is_empty(
    db_session,
):
    stub = StubVoice(heard=None)
    speech = await _speech(db_session, stub)

    assert await speech.transcribe(b"RIFF", terms=["Dassault Systèmes"]) == ""
    await speech.transcribe(b"RIFF", terms=[])

    with_terms, without = stub.asked
    body = with_terms["config"].http_options.extra_body
    assert body == {
        "generationConfig": {
            "audioTranscriptionConfig": {
                "mode": "VERBATIM",
                "languageCodes": ["vi-VN", "fr-FR", "en-US"],
                "customVocabulary": ["Dassault Systèmes"],
            }
        }
    }
    assert without["config"].http_options.extra_body == {
        "generationConfig": {
            "audioTranscriptionConfig": {
                "mode": "VERBATIM",
                "languageCodes": ["vi-VN", "fr-FR", "en-US"],
            }
        }
    }
    part = with_terms["contents"][0].inline_data
    assert (part.data, part.mime_type) == (b"RIFF", "audio/wav")


async def test_a_text_is_said_in_pieces_and_a_reply_without_sound_is_an_error(
    db_session,
):
    stub = StubVoice(chunks=[sound_chunk(b"\1\2"), sound_chunk(b"\3\4", out=30)])
    speech = await _speech(db_session, stub)

    assert [c async for c in speech.speak("Bonjour")] == [b"\1\2", b"\3\4"]
    config = stub.asked[0]["config"]
    assert config.response_modalities == ["AUDIO"]
    voice = config.speech_config.voice_config.prebuilt_voice_config.voice_name
    assert voice == "Kore"
    stub.chunks = [sound_chunk(b"", out=3)]
    with pytest.raises(UpstreamUnavailable) as none:
        [c async for c in speech.speak("Bonjour")]
    assert none.value.code == "ai_response_invalid"
    said, silent = await _rows(db_session)
    assert (said.feature, said.prompt_version, said.status, said.output_tokens) == (
        "voice_speak",
        "voice_speak@1",
        "ok",
        30,
    )
    assert silent.status == "error"


async def test_a_busy_voice_is_asked_again(db_session, monkeypatch):
    monkeypatch.setattr("recruitai.ai.gemini.asyncio.sleep", AsyncMock())
    stub = StubVoice(chunks=[sound_chunk(b"ab", out=1)])
    opened = stub.aio.models.generate_content_stream

    async def busy_once(**kwargs):
        if not stub.asked:
            stub.asked.append(kwargs)
            raise ClientError(429, {})
        return await opened(**kwargs)

    monkeypatch.setattr(stub.aio.models, "generate_content_stream", busy_once)
    speech = await _speech(db_session, stub)

    assert [c async for c in speech.speak("Bonjour")] == [b"ab"]
    assert len(stub.asked) == 2


async def test_sound_already_made_is_counted_when_the_listener_leaves(db_session):
    second = b"\0" * 48_000  # 25 tokens, and the provider has not said a figure yet
    speech = await _speech(db_session, StubVoice(chunks=[sound_chunk(second)] * 2))

    left = speech.speak("Bonjour")
    await anext(left)
    await left.aclose()
    cancelled = speech.speak("Bonjour")
    await anext(cancelled)
    with anyio.CancelScope() as scope:  # what Starlette does to a client that left
        scope.cancel()
        await anext(cancelled)
        await anyio.lowlevel.checkpoint()

    assert [(r.status, r.output_tokens) for r in await _rows(db_session)] == [
        ("error", 25),
        ("error", 25),
    ]


async def test_any_call_stopped_before_its_first_word_still_costs_its_prompt(
    db_session,
):
    speech = await _speech(db_session, StubVoice())
    who = {"org_id": speech._org_id, "user_id": speech._user_id}
    with anyio.CancelScope() as scope:
        async with tracked_call(
            db_session, **who, feature="coach@1", model="m", quota=9
        ) as call:
            call.prompt_estimate = 40
            scope.cancel()
            await anyio.lowlevel.checkpoint()

    [row] = await _rows(db_session)
    assert (row.status, row.input_tokens, row.units, row.estimated) == (
        "error",
        40,
        40,
        True,
    )


async def test_the_route_closes_the_sound_of_a_listener_who_left(db_session):
    stub = StubVoice(chunks=[sound_chunk(b"ab")] * 2)
    speech = await _speech(db_session, stub)
    response = await speak(SpeechIn(text="Bonjour"), ctx=None, speech=speech)

    await anext(response.body_iterator)  # then Starlette stops reading
    await response.background()

    assert [r.status for r in await _rows(db_session)] == ["error"]
    assert (await _rows(db_session))[0].output_tokens == 0  # 2 bytes: under one token
    assert (await _rows(db_session))[0].input_tokens > 0


def test_an_admin_cannot_give_voice_another_model():
    for feature in ("voice_listen", "voice_speak"):
        with pytest.raises(ValidationFailed):
            overrides._validate(_settings(), feature, "gemini", "gemini-3.8-flash")
