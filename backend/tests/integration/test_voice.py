"""Voice: /api/v1/voice (ADR 0091). The real ``get_speech`` over a stub provider client."""

import io
import logging
import wave
from uuid import uuid4

import httpx
import pytest
from google.genai.errors import ServerError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai import dependencies, usage
from recruitai.config import get_settings
from recruitai.modules.identity.models import Membership, User
from recruitai.modules.jobs.models import JobPosting
from tests.fixtures.speech import StubVoice, sound_chunk

LISTEN, SPEAK = "/api/v1/voice/transcripts", "/api/v1/voice/speech"
DOWN = ServerError(503, {"error": {"message": "SECRET SDK TEXT"}})


@pytest.fixture(autouse=True)
def voice(monkeypatch) -> StubVoice:
    stub = StubVoice(heard=" What do I\x00 have today? ", chunks=[sound_chunk(b"ab")])
    settings = get_settings()
    monkeypatch.setattr(settings, "voice_enabled", True)
    monkeypatch.setattr(settings, "ai_max_retries", 0)
    monkeypatch.setattr(dependencies, "_gemini_client", lambda: stub)
    return stub


def _wav(seconds: float = 0.1, *, rate: int = 16_000, channels: int = 1) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\0" * int(seconds * rate) * 2 * channels)
    return out.getvalue()


async def _listen(client, who, data: bytes | None = None) -> httpx.Response:
    file = {"file": ("a.wav", _wav() if data is None else data, "audio/wav")}
    return await client.post(LISTEN, files=file, headers=who)


async def _say(client, who, text: str = "Bonjour") -> httpx.Response:
    return await client.post(SPEAK, json={"text": text}, headers=who)


async def _user(db: AsyncSession, client, who, uid: str) -> tuple[User, str]:
    assert (await client.get("/api/v1/me", headers=who)).status_code == 200
    user = await db.scalar(select(User).where(User.firebase_uid == uid))
    assert user
    org_id = await db.scalar(
        select(Membership.org_id).where(Membership.user_id == user.id)
    )
    return user, org_id


async def _calls(db: AsyncSession) -> list[usage.AiCall]:
    return list(
        await db.scalars(
            select(usage.AiCall), execution_options={"populate_existing": True}
        )
    )


def _used(user: User, org_id: str, feature: str, **tokens: int) -> usage.AiCall:
    return usage.AiCall(
        org_id=org_id,
        user_id=user.id,
        feature=feature,
        model="m",
        prompt_version=feature,
        latency_ms=1,
        status="ok",
        **tokens,
    )


async def test_a_recording_is_heard_and_a_text_is_said_and_neither_is_kept_or_logged(
    client, ada, db_session, voice, caplog
):
    caplog.set_level(logging.DEBUG)

    heard = await _listen(client, ada)
    said = await _say(client, ada, "Vous avez un entretien.")

    assert heard.json() == {"text": "What do I have today?"}
    assert said.content == b"ab"
    assert said.headers["content-type"] == "audio/l16;rate=24000;channels=1"
    assert said.headers["cache-control"] == "no-store"
    rows = await _calls(db_session)
    assert sorted((r.feature, r.status) for r in rows) == [
        ("voice_listen", "ok"),
        ("voice_speak", "ok"),
    ]
    kept = str([vars(r) for r in rows]) + caplog.text
    assert "have today" not in kept and "entretien" not in kept
    assert (await _say(client, ada, "   ")).status_code == 422


async def test_a_password_said_or_to_be_said_is_hidden(client, ada, voice):
    """ADR 0092: speech calls the provider beside the gateway, so it hides by itself."""
    voice.heard = "My password is hunter2!"
    assert (await _listen(client, ada)).json() == {"text": "My password is [PASSWORD]"}
    await _say(client, ada, "Card 4111 1111 1111 1111")
    assert "[CARD_NUMBER]" in str(voice.asked[-1]["contents"])
    assert "4111" not in str(voice.asked[-1])


async def test_switched_off_both_routes_are_not_there(client, ada, monkeypatch):
    monkeypatch.setattr(get_settings(), "voice_enabled", False)
    assert (await _listen(client, ada)).status_code == 404
    assert (await _say(client, ada)).status_code == 404


async def test_only_a_short_mono_16_khz_wav_is_listened_to(client, ada, voice):
    assert (await _listen(client, ada, _wav(120))).status_code == 200
    for data, code in (
        (_wav(122), "voice_too_long"),
        (_wav(rate=48_000), "voice_invalid"),
        (_wav(channels=2), "voice_invalid"),
        (b"not a sound at all", "voice_invalid"),
        (b"", "voice_invalid"),
        (_wav(0), "voice_invalid"),
        (_wav()[:20], "voice_invalid"),
    ):
        answer = await _listen(client, ada, data)
        assert (answer.status_code, answer.json()["code"]) == (422, code), data[:40]
    assert len(voice.asked) == 1


async def test_voice_has_its_own_daily_limits_apart_from_the_number_of_calls(
    client, ada, db_session, monkeypatch, voice
):
    voice.chunks = [sound_chunk(b"ab", out=1)]  # the call that reaches the limit
    settings = get_settings()
    monkeypatch.setattr(settings, "voice_daily_listen_tokens", 100)
    monkeypatch.setattr(settings, "voice_daily_speak_tokens", 100)
    monkeypatch.setattr(settings, "ai_daily_quota_per_user", 2)
    monkeypatch.setattr(settings, "ai_daily_quota_global", 2)
    user, org_id = await _user(db_session, client, ada, "uid-ada")
    user_id, email = user.id, user.email  # a refusal rolls the shared session back
    db_session.add_all([_used(user, org_id, "coach") for _ in range(2)])
    db_session.add(_used(user, org_id, "voice_listen", input_tokens=99))
    db_session.add(_used(user, org_id, "voice_speak", output_tokens=99))
    await db_session.commit()

    assert (await _listen(client, ada)).status_code == 200  # 99 of 100, calls used up
    assert (await _say(client, ada)).status_code == 200
    for refused in (await _listen(client, ada), await _say(client, ada)):
        assert (refused.status_code, refused.json()["code"]) == (429, "quota_exceeded")
    # the voice calls made above are not among the text calls
    assert await usage.count_calls_today(db_session, user_id=user_id) == 2
    monkeypatch.setattr(settings, "voice_daily_speak_tokens", 200)
    for refused_too in (False, True):  # side by side: the first has not finished
        try:
            await usage.reserve_call(
                db_session,
                org_id=org_id,
                user_id=user_id,
                feature="voice_speak",
                model="m",
                prompt_version="voice_speak@1",
                quota=0,
            )
        except usage.QuotaExceeded:
            assert refused_too
        else:
            assert not refused_too
    monkeypatch.setattr(settings, "ai_high_limit_emails", [email])
    assert (await _say(client, ada)).status_code == 200
    monkeypatch.setattr(settings, "ai_high_limit_tokens", 0)  # the shared budget
    assert (await _say(client, ada)).status_code == 429


async def test_an_unverified_address_cannot_use_voice(client, emulator_token, voice):
    tag = uuid4().hex[:8]
    token = emulator_token(f"uid-v-{tag}", f"v-{tag}@example.test", verified=False)
    who = {"Authorization": f"Bearer {token}"}
    for answer in (await _listen(client, who), await _say(client, who)):
        assert (answer.status_code, answer.json()["code"]) == (403, "email_unverified")
    assert voice.asked == []


async def test_the_listener_is_told_the_persons_own_names_and_nobody_elses(
    client, ada, bob, db_session, voice
):
    for who, uid, company in (
        (ada, "uid-ada", "Dassault\tSystèmes\u200b"),
        (bob, "uid-bob", "Bob Secret SA"),
    ):
        _, org_id = await _user(db_session, client, who, uid)
        for name in (company, "Long " + "x" * 100):
            db_session.add(
                JobPosting(
                    org_id=org_id,
                    source="manual",
                    title="Ingénieur données",
                    company=name,
                    data={},
                    schema_version=1,
                )
            )
    await db_session.commit()

    await _listen(client, ada)

    body = voice.asked[0]["config"].http_options.extra_body
    terms = body["generationConfig"]["audioTranscriptionConfig"]["customVocabulary"]
    assert sorted(terms) == ["Dassault Systèmes", "Long " + "x" * 75]  # no title


async def test_the_listener_is_told_the_persons_language_first(
    client, ada, db_session, voice
):
    user, _ = await _user(db_session, client, ada, "uid-ada")
    user.language = "vi"
    await db_session.commit()

    await _listen(client, ada)

    body = voice.asked[0]["config"].http_options.extra_body
    config = body["generationConfig"]["audioTranscriptionConfig"]
    assert config["languageCodes"] == ["vi-VN", "en-US", "fr-FR"]


async def test_a_provider_that_fails_is_a_problem_before_the_sound_and_an_end_after(
    client, ada, db_session, voice, caplog
):
    voice.chunks = [DOWN]
    before = await _say(client, ada)
    assert (before.status_code, before.json()["code"]) == (503, "ai_unavailable")

    voice.chunks = [sound_chunk(b"ab"), DOWN]
    during = await _say(client, ada)

    assert (during.status_code, during.content) == (200, b"ab")
    assert "SECRET" not in before.text + caplog.text
    assert any(r.message == "voice stream failed" for r in caplog.records)
    assert [r.status for r in await _calls(db_session)] == ["error", "error"]
