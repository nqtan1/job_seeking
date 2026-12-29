"""ai/gemini.py: mocked google-genai client — never a real network call."""

import asyncio
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from google.genai import types
from google.genai.errors import ClientError, ServerError
from pydantic import BaseModel
from sqlalchemy import select

from recruitai.ai import gemini
from recruitai.ai.gateway import QuotaExceeded, TextPart
from recruitai.ai.gemini import GeminiGateway
from recruitai.ai.usage import AiCall
from recruitai.config import Settings
from recruitai.core.auth import CurrentUser
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.tenancy import get_org_context


class Extracted(BaseModel):
    name: str


def _settings(**overrides) -> Settings:
    base = {
        "env": "local",
        "database_url": "postgresql+psycopg://u:p@localhost/x_test",
        "firebase_project_id": "demo",
        "ai_max_retries": 2,
        "ai_call_timeout_s": 5.0,
        "ai_daily_quota_per_user": 3,
    }
    base.update(overrides)
    return Settings(_env_file=None, **base)  # type: ignore[call-arg]


def _mock_client(
    response: object | None = None, side_effect: object | None = None
) -> MagicMock:
    client = MagicMock()
    call = AsyncMock()
    if side_effect is not None:
        call.side_effect = side_effect
    else:
        call.return_value = response
    client.aio.models.generate_content = call
    return client


def _fake_response(name: str = "Ada") -> MagicMock:
    resp = MagicMock()
    resp.parsed = Extracted(name=name)
    resp.usage_metadata.prompt_token_count = 10
    resp.usage_metadata.candidates_token_count = 5
    resp.usage_metadata.thoughts_token_count = 0
    resp.usage_metadata.cached_content_token_count = None
    return resp


async def _org_user(db_session):
    ctx = await get_org_context(
        CurrentUser(
            firebase_uid=f"uid-gem-{uuid4().hex[:8]}", email="gem@example.test"
        ),
        db_session,
        x_org_id=None,
    )
    return ctx.org_id, ctx.user_id


async def test_generate_returns_parsed_and_records_one_ai_call(db_session):
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(response=_fake_response())
    gateway = GeminiGateway(
        client=client,
        settings=_settings(),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    result = await gateway.generate(
        schema=Extracted,
        system="extract",
        parts=[TextPart(text="cv text")],
        feature="cv_extract@3",
    )

    assert result == Extracted(name="Ada")
    client.aio.models.generate_content.assert_awaited_once()
    row = (
        await db_session.execute(select(AiCall).where(AiCall.user_id == user_id))
    ).scalar_one()
    assert row.feature == "cv_extract"
    assert row.prompt_version == "cv_extract@3"
    assert row.status == "ok"
    assert row.input_tokens == 10
    assert row.output_tokens == 5
    assert row.model == "gemini-3.5-flash-lite"


async def test_retries_on_server_error_then_succeeds(db_session, monkeypatch):
    monkeypatch.setattr("recruitai.ai.gemini.asyncio.sleep", AsyncMock())
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(
        side_effect=[ServerError(503, {}), ServerError(503, {}), _fake_response()]
    )
    gateway = GeminiGateway(
        client=client,
        settings=_settings(),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    result = await gateway.generate(
        schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
    )

    assert result == Extracted(name="Ada")
    assert client.aio.models.generate_content.await_count == 3


async def test_non_retryable_client_error_raises_immediately(db_session):
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(side_effect=ClientError(400, {}))
    gateway = GeminiGateway(
        client=client,
        settings=_settings(),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    with pytest.raises(UpstreamUnavailable) as err:
        await gateway.generate(
            schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
        )

    assert err.value.code == "ai_unavailable"
    assert client.aio.models.generate_content.await_count == 1
    row = (
        await db_session.execute(select(AiCall).where(AiCall.user_id == user_id))
    ).scalar_one()
    assert row.status == "error"


async def test_exhausts_retries_and_raises(db_session, monkeypatch):
    monkeypatch.setattr("recruitai.ai.gemini.asyncio.sleep", AsyncMock())
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(side_effect=ServerError(503, {}))
    gateway = GeminiGateway(
        client=client,
        settings=_settings(ai_max_retries=2),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    with pytest.raises(UpstreamUnavailable) as err:
        await gateway.generate(
            schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
        )

    assert err.value.code == "ai_unavailable"
    assert client.aio.models.generate_content.await_count == 3  # 1 + 2 retries


async def test_call_timeout_is_enforced(db_session):
    import asyncio

    async def _hangs(**kwargs):
        await asyncio.sleep(10)

    org_id, user_id = await _org_user(db_session)
    client = _mock_client()
    client.aio.models.generate_content = AsyncMock(side_effect=_hangs)
    gateway = GeminiGateway(
        client=client,
        settings=_settings(ai_call_timeout_s=0.01, ai_max_retries=0),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    with pytest.raises(UpstreamUnavailable) as exc_info:
        await gateway.generate(
            schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
        )
    assert exc_info.value.code == "ai_timeout"


async def test_a_step_of_a_work_that_hangs_is_asked_once_more(db_session, monkeypatch):
    """2026-12-25: a request silent for two minutes ended the whole Work."""
    import asyncio

    hung = iter([True, False, True])

    async def _call(**kwargs):
        if next(hung):
            await asyncio.sleep(10)
        return _fake_response()

    monkeypatch.setattr(gemini, "STALLED_S", 0.05)
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(side_effect=_call)
    gateway = GeminiGateway(
        client=client,
        settings=_settings(ai_call_timeout_s=0.3, ai_max_retries=0),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )
    ask = {"schema": Extracted, "system": "s", "parts": [TextPart(text="x")]}
    assert (await gateway.generate(**ask, feature="session@x")).name == "Ada"
    assert client.aio.models.generate_content.await_count == 2
    with pytest.raises(UpstreamUnavailable):  # any other feature: one try, as before
        await gateway.generate(**ask, feature="letter@x")
    assert client.aio.models.generate_content.await_count == 3


async def test_mismatched_schema_raises_upstream_unavailable(db_session):
    class Other(BaseModel):
        n: int

    org_id, user_id = await _org_user(db_session)
    resp = MagicMock()
    resp.parsed = Other(n=1)  # not an Extracted
    resp.usage_metadata = None
    resp.text = "not what was asked"
    client = _mock_client(response=resp)
    gateway = GeminiGateway(
        client=client,
        settings=_settings(),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    with pytest.raises(UpstreamUnavailable):
        await gateway.generate(
            schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
        )


async def test_quota_exceeded_raises_before_calling_the_model(db_session):
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(response=_fake_response())
    gateway = GeminiGateway(
        client=client,
        settings=_settings(ai_daily_quota_per_user=1),
        db=db_session,
        org_id=org_id,
        user_id=user_id,
    )

    await gateway.generate(
        schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
    )  # first call: within quota

    with pytest.raises(QuotaExceeded):
        await gateway.generate(
            schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
        )

    assert (
        client.aio.models.generate_content.await_count == 1
    )  # never called the 2nd time


async def _gemini_chunks(
    *texts: str, fail: Exception | None = None, hang: bool = False
):
    import asyncio

    for i, text in enumerate(texts):
        usage = MagicMock(
            prompt_token_count=11,
            candidates_token_count=4,
            thoughts_token_count=0,
            cached_content_token_count=None,
        )
        last = i == len(texts) - 1
        yield MagicMock(text=text, usage_metadata=usage if last and not fail else None)
    if fail is not None:
        raise fail
    if hang:
        await asyncio.sleep(10)


def _stream_gateway(db, org_id, user_id, chunks, **settings):
    client = MagicMock()
    client.aio.models.generate_content_stream = AsyncMock(return_value=chunks)
    gateway = GeminiGateway(
        client=client,
        settings=_settings(**settings),
        db=db,
        org_id=org_id,
        user_id=user_id,
    )
    return gateway, client


async def test_stream_yields_text_and_records_one_ok_call_with_tokens(db_session):
    org_id, user_id = await _org_user(db_session)
    gateway, client = _stream_gateway(
        db_session, org_id, user_id, _gemini_chunks("Bon", "jour")
    )

    out = [
        c
        async for c in gateway.stream(
            system="s", parts=[TextPart(text="hi")], feature="coach@1"
        )
    ]

    assert out == ["Bon", "jour"]
    row = (
        await db_session.execute(select(AiCall).where(AiCall.user_id == user_id))
    ).scalar_one()
    assert (row.status, row.input_tokens, row.output_tokens) == ("ok", 11, 4)
    assert (row.feature, row.prompt_version) == ("coach", "coach@1")
    assert client.aio.models.generate_content_stream.await_count == 1


async def test_stream_over_quota_raises_before_calling_the_model(db_session):
    org_id, user_id = await _org_user(db_session)
    gateway, client = _stream_gateway(
        db_session, org_id, user_id, _gemini_chunks("x"), ai_daily_quota_per_user=0
    )
    with pytest.raises(QuotaExceeded):
        async for _ in gateway.stream(
            system="s", parts=[TextPart(text="hi")], feature="coach@1"
        ):
            pass
    assert client.aio.models.generate_content_stream.await_count == 0


async def test_stream_failure_mid_reply_is_a_clean_error_and_the_call_is_marked_failed(
    db_session,
):
    org_id, user_id = await _org_user(db_session)
    gateway, client = _stream_gateway(
        db_session, org_id, user_id, _gemini_chunks("Bon", fail=ServerError(503, {}))
    )
    got: list[str] = []
    with pytest.raises(UpstreamUnavailable) as err:
        async for chunk in gateway.stream(
            system="s", parts=[TextPart(text="hi")], feature="coach@1"
        ):
            got.append(chunk)
    assert got == ["Bon"] and err.value.code == "ai_unavailable"
    client.aio.models.generate_content_stream.assert_awaited_once()  # never asked again
    row = (
        await db_session.execute(select(AiCall).where(AiCall.user_id == user_id))
    ).scalar_one()
    assert row.status == "error"


async def test_stream_idle_timeout_is_enforced_per_chunk(db_session):
    org_id, user_id = await _org_user(db_session)
    gateway, _ = _stream_gateway(
        db_session,
        org_id,
        user_id,
        _gemini_chunks("Bon", hang=True),
        ai_call_timeout_s=0.05,
    )
    with pytest.raises(UpstreamUnavailable) as err:
        async for _ in gateway.stream(
            system="s", parts=[TextPart(text="hi")], feature="coach@1"
        ):
            pass
    assert err.value.code == "ai_timeout"


async def test_a_dropped_connection_is_retried_then_a_clean_upstream_error(
    db_session, monkeypatch
):
    import httpx2

    monkeypatch.setattr("recruitai.ai.gemini.asyncio.sleep", AsyncMock())
    org_id, user_id = await _org_user(db_session)
    client = _mock_client(side_effect=httpx2.ConnectError("connection reset"))
    gateway = GeminiGateway(
        client=client, settings=_settings(ai_max_retries=2), db=db_session,
        org_id=org_id, user_id=user_id,
    )  # fmt: skip

    with pytest.raises(UpstreamUnavailable) as err:
        await gateway.generate(
            schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
        )

    assert err.value.code == "ai_unavailable"
    assert (
        client.aio.models.generate_content.await_count == 3
    )  # 1 try + 2 retries, not a bare 500


async def test_the_real_sdk_asks_v1beta_and_its_dropped_connection_is_retried(
    db_session, monkeypatch
):
    """The real client against a server that hangs up: a mock cannot tell that the SDK changed its
    HTTP library (httpx to httpx2) or its default API version, both in google-genai 3.0."""
    asked: list[str] = []

    async def hang_up(
        reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        asked.append((await reader.readline()).decode().split()[1])
        writer.close()

    server = await asyncio.start_server(hang_up, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    monkeypatch.setenv("GOOGLE_GEMINI_BASE_URL", f"http://127.0.0.1:{port}")
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    monkeypatch.setattr("recruitai.ai.gemini.asyncio.sleep", AsyncMock())
    settings = _settings(gemini_api_key="k", google_genai_use_vertexai=False)
    org_id, user_id = await _org_user(db_session)
    gateway = GeminiGateway(
        client=gemini.build_client(settings), settings=settings, db=db_session,
        org_id=org_id, user_id=user_id,
    )  # fmt: skip

    async with server:
        with pytest.raises(UpstreamUnavailable) as err:
            await gateway.generate(
                schema=Extracted, system="s", parts=[TextPart(text="x")], feature="f"
            )

    assert err.value.code == "ai_unavailable"
    assert len(asked) == 3  # 1 try + 2 retries
    assert all(path.startswith("/v1beta/") for path in asked)


async def _converse_chunks(*part_lists):
    from google.genai import types

    for parts in part_lists:
        yield MagicMock(
            candidates=[MagicMock(content=types.Content(role="model", parts=parts))],
            usage_metadata=MagicMock(
                prompt_token_count=20,
                candidates_token_count=5,
                thoughts_token_count=7,
                cached_content_token_count=None,
            ),
        )


async def test_converse_yields_thoughts_text_usage_and_whole_tool_calls(db_session):
    from google.genai import types

    from recruitai.ai.gateway import (
        TextDelta,
        ThoughtDelta,
        ToolCalls,
        ToolSpec,
        Usage,
        UserTurn,
    )

    org_id, user_id = await _org_user(db_session)
    parts = [
        types.Part(text="hidden reasoning", thought=True),
        types.Part(text="Let me look."),
        types.Part(function_call=types.FunctionCall(name="get_job", args={})),
    ]
    gateway, client = _stream_gateway(
        db_session, org_id, user_id, _converse_chunks(parts[:2], parts[2:])
    )

    out = [
        e
        async for e in gateway.converse(
            system="s",
            turns=[UserTurn("hi")],
            tools=[
                ToolSpec(
                    "get_job", "Read the job.", {"type": "object", "properties": {}}
                )
            ],
            feature="coach@3",
            allow_tools=False,
        )
    ]

    assert out[0] == ThoughtDelta("hidden reasoning")  # shown as the model's reasoning
    assert out[1] == TextDelta("Let me look.")
    # Gemini counts the thinking apart from the answer; the true output is both (5 + 7)
    assert out[2] == Usage(input=20, output=12, thinking=7)
    assert isinstance(out[3], ToolCalls) and out[3].calls[0].name == "get_job"
    assert len(out[3].raw.parts) == 3  # replayed verbatim next step
    assert client.aio.models.generate_content_stream.await_args.kwargs[
        "config"
    ].thinking_config.include_thoughts
    config = client.aio.models.generate_content_stream.await_args.kwargs["config"]
    assert config.tool_config.function_calling_config.mode == "NONE"  # forced answer
    row = (
        await db_session.execute(select(AiCall).where(AiCall.user_id == user_id))
    ).scalar_one()
    assert (row.status, row.input_tokens) == ("ok", 20)

    gateway, client = _stream_gateway(
        db_session, org_id, user_id, _converse_chunks(parts[:2], parts[2:])
    )
    spec = ToolSpec("get_job", "Read.", {"type": "object", "properties": {}})
    async for _ in gateway.converse(
        system="s", turns=[UserTurn("hi")], tools=[spec], feature="coach@3",
        must_call=True,
    ):  # fmt: skip
        pass
    config = client.aio.models.generate_content_stream.await_args.kwargs["config"]
    assert config.tool_config.function_calling_config.mode == "ANY"  # forced call


async def test_a_follow_up_call_of_the_turn_is_counted_but_not_refused_by_quota(
    db_session,
):
    from recruitai.ai.gateway import UserTurn

    org_id, user_id = await _org_user(db_session)
    gateway, _ = _stream_gateway(
        db_session,
        org_id,
        user_id,
        _converse_chunks([]),
        ai_daily_quota_per_user=0,
    )
    with pytest.raises(QuotaExceeded):  # a new turn is refused over quota
        async for _ in gateway.converse(
            system="s", turns=[UserTurn("hi")], tools=[], feature="coach@3"
        ):
            pass
    async for _ in gateway.converse(  # but its own follow-up step runs
        system="s",
        turns=[UserTurn("hi")],
        tools=[],
        feature="coach@3",
        continuation=True,
    ):
        pass


async def test_converse_hands_the_files_of_a_turn_over_as_they_are(db_session):
    from recruitai.ai.gateway import FilePart, UserTurn

    org_id, user_id = await _org_user(db_session)
    gateway, client = _stream_gateway(db_session, org_id, user_id, _converse_chunks([]))
    files = (TextPart("f1:"), FilePart(b"%PDF-1.4", "application/pdf", 2))
    async for _ in gateway.converse(
        system="s", turns=[UserTurn("Read it", files)], tools=[], feature="coach@3"
    ):
        pass
    sent = client.aio.models.generate_content_stream.await_args.kwargs["contents"]
    first, pdf, last = sent[0].parts
    assert (first.text, last.text) == ("f1:", "Read it")  # the words come last
    blob = pdf.inline_data
    assert (blob.mime_type, blob.data) == ("application/pdf", b"%PDF-1.4")


async def test_a_search_reads_pages_only_when_switched_on_and_counts_what_it_read(
    db_session,
):
    org_id, user_id = await _org_user(db_session)
    response = types.GenerateContentResponse(
        candidates=[
            types.Candidate(
                content=types.Content(parts=[types.Part(text="Three months.")]),
                grounding_metadata=types.GroundingMetadata(
                    grounding_chunks=[
                        types.GroundingChunk(
                            web=types.GroundingChunkWeb(
                                uri="https://a.example/", title="a"
                            )
                        )
                    ],
                    grounding_supports=[
                        types.GroundingSupport(
                            segment=types.Segment(end_index=13, text="Three months."),
                            grounding_chunk_indices=[0],
                        )
                    ],
                ),
            )
        ],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=10,
            candidates_token_count=5,
            tool_use_prompt_token_count=700,
        ),
    )
    for on in (False, True):
        client = _mock_client(response)
        gateway = GeminiGateway(
            client=client,
            settings=_settings(page_reader_enabled=on),
            db=db_session,
            org_id=org_id,
            user_id=user_id,
        )
        answer = await gateway.ground(query="q", system="s", feature="coach@1")
        assert answer.sources[0].quote == "Three months."
        config = client.aio.models.generate_content.await_args.kwargs["config"]
        assert [t.url_context is not None for t in config.tools] == [False, True][: 1 + on]  # fmt: skip
    rows = await db_session.scalars(select(AiCall).where(AiCall.user_id == user_id))
    read = sorted(r.input_tokens for r in rows)
    assert read == [10, 710]


def test_a_search_answer_marks_each_passage_with_its_source():
    """Google's offsets are in bytes ("é" is two) and its index counts results we do not list."""
    text = "Le préavis est de 3 mois. Un usage local peut jouer."
    end = len("Le préavis est de 3 mois.".encode())
    meta = types.GroundingMetadata(
        grounding_supports=[
            types.GroundingSupport(
                segment=types.Segment(end_index=end), grounding_chunk_indices=[0, 2]
            )
        ]
    )
    assert gemini._cited(text, meta, {2: 1}) == (
        "Le préavis est de 3 mois.[1] Un usage local peut jouer."
    )
    assert gemini._cited(text, types.GroundingMetadata(), {}) == text


async def test_a_safety_refusal_is_blocked_not_an_outage(db_session):
    from google.genai import types

    from recruitai.ai.gateway import UserTurn, provider_errors
    from recruitai.core.errors import AiBlocked

    refused = types.GenerateContentResponse(
        prompt_feedback=types.GenerateContentResponsePromptFeedback(
            block_reason=types.BlockedReason.SAFETY
        )
    )
    cut = types.GenerateContentResponse(
        candidates=[
            types.Candidate(finish_reason=types.FinishReason.PROHIBITED_CONTENT)
        ]
    )

    async def answer(chunk):
        yield chunk

    org_id, user_id = await _org_user(db_session)
    for chunk in (refused, cut):
        gateway, _ = _stream_gateway(db_session, org_id, user_id, answer(chunk))
        with pytest.raises(AiBlocked):
            async for _ in gateway.converse(
                system="s", turns=[UserTurn("hi")], tools=[], feature="coach@3"
            ):
                pass

    class Refused(Exception):  # an OpenAI-compatible server says it in the error
        code = "content_filter"

    with pytest.raises(AiBlocked), provider_errors(Refused):
        raise Refused


async def _refused_at_first_read():
    """With no tools the SDK sends the request only when the reply is first read."""
    raise ClientError(429, {})
    yield


async def test_a_busy_model_is_asked_again_before_the_first_chunk(
    db_session, monkeypatch
):
    from recruitai.ai.gateway import UserTurn

    monkeypatch.setattr("recruitai.ai.gemini.asyncio.sleep", AsyncMock())
    org_id, user_id = await _org_user(db_session)
    gateway, client = _stream_gateway(db_session, org_id, user_id, None)
    opened = client.aio.models.generate_content_stream
    opened.side_effect = [_refused_at_first_read(), _gemini_chunks("Bon")]
    said = gateway.stream(system="s", parts=[], feature="coach@1")
    assert [c async for c in said] == ["Bon"]

    # a chat turn is asked again by the chat itself, once for every vendor: never by both
    opened.side_effect = [ClientError(429, {})]
    turn = gateway.converse(
        system="s", turns=[UserTurn("hi")], tools=[], feature="coach@1"
    )
    with pytest.raises(UpstreamUnavailable):
        [e async for e in turn]
    assert opened.await_count == 3


async def test_a_cut_answer_is_logged_and_a_blocked_search_says_so(db_session, caplog):
    from recruitai.core.errors import AiBlocked

    def ended(reason):
        return types.GenerateContentResponse(
            candidates=[types.Candidate(finish_reason=reason)]
        )

    async def answer():
        yield ended(types.FinishReason.MAX_TOKENS)

    org_id, user_id = await _org_user(db_session)
    gateway, client = _stream_gateway(db_session, org_id, user_id, answer())
    async for _ in gateway.stream(system="s", parts=[], feature="coach@1"):
        pass
    assert "ai answer cut at the output limit" in caplog.messages

    client.aio.models.generate_content = AsyncMock(
        return_value=ended(types.FinishReason.SAFETY)
    )
    with pytest.raises(AiBlocked):
        await gateway.ground(query="q", system="s", feature="flow_web_search@3")
