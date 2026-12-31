"""ai/claude.py and ai/openai.py: the vendors' real SDKs over a made-up network, so what is checked is
the request that would leave and the reply as it arrives. Never a real call."""

import asyncio
import base64
import json
from io import BytesIO
from types import SimpleNamespace

import httpx2
import pytest
from anthropic import AsyncAnthropic
from openai import AsyncOpenAI
from PIL import Image
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from websockets.asyncio.server import serve

from recruitai.ai.claude import ClaudeGateway, _blocks
from recruitai.ai.gateway import (
    FilePart,
    TextDelta,
    TextPart,
    ThoughtDelta,
    ToolCallTurn,
    ToolResult,
    ToolResultTurn,
    ToolSpec,
    Usage,
    UserTurn,
)
from recruitai.ai.openai import OpenAIGateway, OpenAISpeech
from recruitai.ai.usage import AiCall
from recruitai.config import ProviderModels
from recruitai.core.errors import AiBlocked, UpstreamUnavailable
from recruitai.modules.coach.service import _passes
from recruitai.modules.identity.models import User
from tests.unit.test_gemini_gateway import _org_user, _settings

VENDORS = ("anthropic", "openai")
LOOKUP = ToolSpec("lookup", "Looks up.", {"properties": {"word": {"type": "string"}}})


class Extracted(BaseModel):
    name: str = Field("nobody", max_length=5)
    score: int = Field(ge=0, le=10)


def _sse(events: list[dict]) -> httpx2.Response:
    body = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events)
    return httpx2.Response(
        200, headers={"content-type": "text/event-stream"}, text=body
    )


def _claude(blocks: list[dict], stop: str = "end_turn") -> httpx2.Response:
    usage = {
        "input_tokens": 10,
        "cache_creation_input_tokens": 20,
        "cache_read_input_tokens": 70,
        "output_tokens": 1,
    }
    message = {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-x",
        "content": [], "stop_reason": None, "stop_sequence": None, "usage": usage,
    }  # fmt: skip
    events: list[dict] = [{"type": "message_start", "message": message}]
    for i, block in enumerate(blocks):
        empty, deltas = dict(block), []
        if block["type"] == "text":
            deltas = [
                {"type": "citations_delta", "citation": c}
                for c in block.get("citations", [])
            ]
            deltas.append({"type": "text_delta", "text": block["text"]})
            empty = {"type": "text", "text": ""}
        elif block["type"] == "thinking":
            deltas = [
                {"type": "thinking_delta", "thinking": block["thinking"]},
                {"type": "signature_delta", "signature": block["signature"]},
            ]
            empty = {"type": "thinking", "thinking": "", "signature": ""}
        elif block["type"] == "tool_use":
            deltas = [
                {"type": "input_json_delta", "partial_json": json.dumps(block["input"])}
            ]
            empty = {**block, "input": {}}
        events.append(
            {"type": "content_block_start", "index": i, "content_block": empty}
        )
        events += [
            {"type": "content_block_delta", "index": i, "delta": d} for d in deltas
        ]
        events.append({"type": "content_block_stop", "index": i})
    events.append(
        {
            "type": "message_delta",
            "delta": {"stop_reason": stop, "stop_sequence": None},
            "usage": {"output_tokens": 30},
        }
    )
    return _sse([*events, {"type": "message_stop"}])


def _reply(output: list[dict], **more: object) -> dict:
    return {
        "id": "resp_1", "object": "response", "created_at": 0, "model": "gpt-x",
        "status": "completed", "error": None, "incomplete_details": None,
        "instructions": None, "metadata": {}, "output": output,
        "parallel_tool_calls": True, "temperature": None, "tool_choice": "auto",
        "tools": [], "top_p": None,
        "usage": {
            "input_tokens": 100, "input_tokens_details": {"cached_tokens": 70},
            "output_tokens": 30, "output_tokens_details": {"reasoning_tokens": 5},
            "total_tokens": 130,
        },
        **more,
    }  # fmt: skip


def _said(text: str, **more: object) -> dict:
    part = {"type": "output_text", "text": text, "annotations": [], **more}
    return {
        "type": "message", "id": "m", "role": "assistant", "status": "completed",
        "content": [part],
    }  # fmt: skip


def _openai(output: list[dict], **more: object) -> httpx2.Response:
    return httpx2.Response(200, json=_reply(output, **more))


def _openai_stream(output: list[dict], **more: object) -> httpx2.Response:
    events = []
    for item in output:
        if item["type"] == "reasoning":
            events.append(
                {
                    "type": "response.reasoning_summary_text.delta",
                    "delta": item["summary"][0]["text"],
                }
            )
        for part in item.get("content") or []:
            if part["type"] == "output_text":
                events.append(
                    {"type": "response.output_text.delta", "delta": part["text"]}
                )
    last = {"type": "response.completed", "response": _reply(output, **more)}
    return _sse([*events, last])


async def _gateway(db, vendor: str, *replies: httpx2.Response):
    """The gateway and the list its requests are written to."""
    sent: list[SimpleNamespace] = []
    waiting = list(replies)

    def answer(request: httpx2.Request) -> httpx2.Response:
        raw = request.content
        body = json.loads(raw) if raw.startswith(b"{") else raw
        sent.append(
            SimpleNamespace(
                path=request.url.path,
                body=body,
                beta=request.headers.get("anthropic-beta"),
            )
        )
        reply = waiting.pop(0)
        return reply(request) if callable(reply) else reply

    http = httpx2.AsyncClient(transport=httpx2.MockTransport(answer))
    org_id, user_id = await _org_user(db)
    settings = _settings(
        provider_models={
            "anthropic": ProviderModels(fast="haiku", smart="sonnet"),
            "openai": ProviderModels(
                fast="luna", smart="sol", listen="ears", speak="mouth", embed="vec"
            ),
        },
        ai_daily_quota_per_user=50,
    )
    kind, client = (
        (ClaudeGateway, AsyncAnthropic(api_key="k", http_client=http, max_retries=0))
        if vendor == "anthropic"
        else (OpenAIGateway, AsyncOpenAI(api_key="k", http_client=http, max_retries=0))
    )
    bound = {"settings": settings, "db": db, "org_id": org_id, "user_id": user_id}
    return kind(client=client, **bound), sent, bound


async def _row(db, user_id):
    mine = select(AiCall).where(AiCall.user_id == user_id)
    rows = await db.scalars(mine.order_by(AiCall.created_at.desc(), AiCall.id.desc()))
    return rows.first()


async def _verify(db, user_id) -> None:
    """Voice is for verified addresses only."""
    await db.execute(update(User).where(User.id == user_id).values(email_verified=True))
    await db.commit()


@pytest.mark.parametrize("vendor", VENDORS)
async def test_generate_asks_for_the_schema_and_counts_the_whole_prompt(
    db_session, vendor
):
    def said(text: str) -> httpx2.Response:
        if vendor == "anthropic":
            return _claude([{"type": "text", "text": text}])
        return _openai([_said(text)])

    good, long = '{"name": "Ada", "score": 7}', '{"name": "Too long", "score": 7}'
    gateway, sent, bound = await _gateway(db_session, vendor, said(good), said(long))
    parts = [
        TextPart("cv"),
        TextPart(""),
        FilePart(b"%PDF", "application/pdf"),
        FilePart(b"png", "image/png"),
    ]
    ask = {"schema": Extracted, "system": "s", "parts": parts, "feature": "fit@1"}

    assert await gateway.generate(**ask) == Extracted(name="Ada", score=7)

    body = sent[0].body
    row = await _row(db_session, bound["user_id"])
    assert (row.input_tokens, row.cached_tokens, row.output_tokens) == (100, 70, 30)
    assert "temperature" not in body
    if vendor == "anthropic":
        assert (body["model"], body["output_config"]["effort"]) == ("haiku", "low")
        schema = body["output_config"]["format"]["schema"]
        kinds = [b["type"] for b in body["messages"][0]["content"]]
        assert kinds == ["text", "document", "image"]  # an empty text is a 400
    else:
        assert (body["model"], body["reasoning"], body["store"]) == (
            "luna",
            {"effort": "low"},
            False,
        )
        schema = body["text"]["format"]["schema"]
        assert schema["required"] == ["name", "score"]
        assert "default" not in schema["properties"]["name"]
        kinds = [b["type"] for b in body["input"][0]["content"]]
        assert kinds == ["input_text", "input_text", "input_file", "input_image"]
    assert schema["additionalProperties"] is False

    with pytest.raises(UpstreamUnavailable) as bad:  # a limit the vendor did not keep
        await gateway.generate(**ask)
    assert bad.value.code == "ai_response_invalid"


@pytest.mark.parametrize("vendor", VENDORS)
async def test_a_tool_turn_goes_back_as_the_model_wrote_it(db_session, vendor):
    if vendor == "anthropic":
        made = [
            {"type": "thinking", "thinking": "hm", "signature": "sealed"},
            {"type": "tool_use", "id": "c1", "name": "lookup", "input": {"word": "é"}},
        ]
        replies = [
            _claude(made, "tool_use"),
            _claude([{"type": "text", "text": "Done"}]),
        ]
    else:
        made = [
            {
                "type": "reasoning", "id": "r1", "encrypted_content": "sealed",
                "summary": [{"type": "summary_text", "text": "hm"}],
            },
            {
                "type": "function_call", "id": "f1", "call_id": "c1", "name": "lookup",
                "arguments": '{"word": "é"}', "status": "completed",
            },
        ]  # fmt: skip
        replies = [_openai_stream(made), _openai_stream([_said("Done")])]
    gateway, sent, _ = await _gateway(db_session, vendor, *replies)
    ask = {"system": "s", "tools": [LOOKUP], "feature": "coach@1", "model": "smart"}
    turns = [UserTurn("Look it up")]

    first = [e async for e in gateway.converse(turns=turns, must_call=True, **ask)]
    assert first[0] == ThoughtDelta("hm")
    assert isinstance(first[1], Usage)
    calls = first[-1]
    assert [(c.name, c.args) for c in calls.calls] == [("lookup", {"word": "é"})]

    turns += [
        ToolCallTurn(calls.calls, calls.raw),
        ToolResultTurn([ToolResult("lookup", {"found": "été"})]),
    ]
    second = [
        e
        async for e in gateway.converse(
            turns=turns, allow_tools=False, continuation=True, **ask
        )
    ]
    assert second[0] == TextDelta("Done")

    one, two = sent[0].body, sent[1].body
    result = '{"found": "été"}'
    if vendor == "anthropic":
        # a forced call is a 400 on these models: asked in words, in the last message only
        assert one["tool_choice"] == {"type": "auto"}
        assert "calling one of your tools" in one["messages"][-1]["content"][-1]["text"]
        assert two["tool_choice"] == {"type": "none"}
        thinking, call = two["messages"][1]["content"]
        assert (thinking["signature"], call["id"]) == ("sealed", "c1")
        assert two["messages"][2]["content"] == [
            {"type": "tool_result", "tool_use_id": "c1", "content": result}
        ]
        # the tools change between two steps: without this the replay is refused
        binding = two["thinking"]["block_binding"]
        assert binding == {"prefix_mismatch_behavior": "drop_block"}
        assert "thinking-binding-controls" in sent[1].beta
    else:
        assert (one["tool_choice"], two["tool_choice"]) == ("required", "none")
        assert one["include"] == ["reasoning.encrypted_content"]
        reasoning, call, output = two["input"][1:]
        assert (reasoning["encrypted_content"], call["call_id"]) == ("sealed", "c1")
        assert output == {
            "type": "function_call_output",
            "call_id": "c1",
            "output": result,
        }


@pytest.mark.parametrize("vendor", VENDORS)
async def test_a_refusal_is_not_an_outage_and_a_busy_vendor_is(db_session, vendor):
    if vendor == "anthropic":
        refusal = _claude([], "refusal")
        cut = _claude(
            [{"type": "tool_use", "id": "c", "name": "lookup", "input": {}}],
            "max_tokens",
        )
    else:
        no = {"type": "refusal", "refusal": "I can't."}
        refusal = _openai_stream([{**_said(""), "content": [no]}])
        call = {
            "type": "function_call", "id": "f", "call_id": "c", "name": "lookup",
            "arguments": "{", "status": "incomplete",
        }  # fmt: skip
        cut = _openai_stream(
            [call],
            status="incomplete",
            incomplete_details={"reason": "max_output_tokens"},
        )
    busy = httpx2.Response(529, json={"error": {"type": "overloaded", "message": "x"}})
    wrong = httpx2.Response(401, json={"error": {"type": "auth", "message": "x"}})
    gateway, _, _ = await _gateway(db_session, vendor, refusal, cut, busy, wrong)

    async def ask() -> list[object]:
        return [
            e
            async for e in gateway.converse(
                system="s", turns=[UserTurn("q")], tools=[LOOKUP], feature="coach@1"
            )
        ]

    with pytest.raises(AiBlocked):
        await ask()
    assert [type(e) for e in await ask()] == [Usage]  # a call cut short is never run
    with pytest.raises(UpstreamUnavailable) as later:
        await ask()
    with pytest.raises(UpstreamUnavailable) as never:
        await ask()
    # what the chat reads to decide whether to try again
    assert (_passes(later.value), _passes(never.value)) == (True, False)


@pytest.mark.parametrize("vendor", VENDORS)
async def test_a_reply_that_breaks_off_or_falls_silent_or_is_stopped(
    db_session, vendor
):
    """Busy once the reply had begun passes; silence is a timeout; Stop closes the connection."""
    if vendor == "anthropic":
        error = {
            "type": "error",
            "error": {"type": "overloaded_error", "message": "x"},
        }
        first = _claude([{"type": "text", "text": "Hi"}]).text
    else:
        error = {
            "type": "error", "code": "rate_limit_exceeded", "message": "x",
            "param": None, "sequence_number": 1,
        }  # fmt: skip
        first = _openai_stream([_said("Hi")]).text

    class Open(httpx2.AsyncByteStream):
        closed = False

        async def __aiter__(self):
            yield first.encode()
            await asyncio.sleep(60)

        async def aclose(self) -> None:
            self.closed = True

    def silent(request: httpx2.Request) -> httpx2.Response:
        if vendor == "openai":  # there our own clock says it (``wait_for``)
            raise TimeoutError
        raise httpx2.ReadTimeout("silent", request=request)

    line = Open()
    sse = {"content-type": "text/event-stream"}
    gateway, _, _ = await _gateway(
        db_session,
        vendor,
        _sse([error]),
        silent,
        httpx2.Response(200, headers=sse, stream=line),
    )

    def ask():
        return gateway.converse(
            system="s", turns=[UserTurn("q")], tools=[], feature="coach@1"
        )

    with pytest.raises(UpstreamUnavailable) as busy:
        await anext(ask())
    assert _passes(busy.value)
    with pytest.raises(UpstreamUnavailable) as timeout:
        await anext(ask())
    assert timeout.value.code == "ai_timeout"
    events = ask()
    assert await anext(events) == TextDelta("Hi")
    await events.aclose()
    assert line.closed


def test_a_picture_too_big_for_claude_is_made_smaller():
    out = BytesIO()
    Image.effect_noise((3000, 3000), 90).save(out, "BMP")
    assert len(out.getvalue()) > 7_000_000
    [block] = _blocks([FilePart(out.getvalue(), "image/png")])
    sent = base64.b64decode(block["source"]["data"])
    assert block["source"]["media_type"] == "image/jpeg"
    assert len(sent) < 7_000_000 and sent.startswith(b"\xff\xd8")


@pytest.mark.parametrize("vendor", VENDORS)
async def test_a_web_answer_names_its_sources(db_session, vendor):
    if vendor == "anthropic":

        def cite(url: str) -> dict:
            return {
                "type": "web_search_result_location", "url": url, "title": "A page",
                "cited_text": "q", "encrypted_index": "x",
            }  # fmt: skip

        reply = _claude(
            [
                {"type": "text", "text": "I'll search."},
                {
                    "type": "server_tool_use", "id": "s1", "name": "web_search",
                    "input": {"query": "pay in Lyon"},
                },
                {"type": "web_search_tool_result", "tool_use_id": "s1", "content": []},
                {"type": "text", "text": "It pays 40k.", "citations": [cite("https://a.fr")]},
                {"type": "text", "text": " Or not.", "citations": [cite("javascript:x")]},
            ]
        )  # fmt: skip
        said, cited = "It pays 40k. Or not.", "It pays 40k.[1] Or not."
    else:
        said = "It pays 40k ([a.fr](https://a.fr)). Or not."
        cited = "It pays 40k ([a.fr](https://a.fr))[1]. Or not."
        link = {
            "type": "url_citation", "url": "https://a.fr", "title": "A page",
            "start_index": 12, "end_index": said.index("))") + 1,
        }  # fmt: skip
        search = {
            "type": "web_search_call", "id": "w", "status": "completed",
            "action": {"type": "search", "queries": ["pay in Lyon"]},
        }  # fmt: skip
        reply = _openai([search, _said(said, annotations=[link])])
    gateway, sent, _ = await _gateway(db_session, vendor, reply)

    got = await gateway.ground(query="pay?", system="s", feature="coach@1")

    assert (got.text, got.cited) == (said, cited)
    assert [(s.uri, s.title) for s in got.sources] == [("https://a.fr", "A page")]
    assert got.queries == ["pay in Lyon"]
    assert "web_search" in sent[0].body["tools"][0]["type"]


async def test_openai_embeds_at_the_length_of_the_index_and_hears(db_session):
    def vectors(*lengths: int) -> httpx2.Response:
        data = [
            {"object": "embedding", "index": i, "embedding": [float(i)] * n}
            for i, n in reversed(list(enumerate(lengths)))
        ]
        usage = {"prompt_tokens": 9, "total_tokens": 9}
        return httpx2.Response(
            200, json={"object": "list", "model": "vec", "data": data, "usage": usage}
        )

    heard = httpx2.Response(
        200, json={"text": "Bonjour", "usage": {"type": "duration", "seconds": 4}}
    )
    gateway, sent, bound = await _gateway(
        db_session, "openai", vectors(768, 768), vectors(1536), heard
    )

    got = await gateway.embed(["a", "b"], feature="knowledge_embed", model="vec")
    assert [v[0] for v in got] == [0.0, 1.0]  # in the order asked
    assert sent[0].body["dimensions"] == 768
    with pytest.raises(UpstreamUnavailable):
        await gateway.embed(["a"], feature="knowledge_embed", model="vec")

    speech = OpenAISpeech(client=gateway._client, **bound)
    await _verify(db_session, bound["user_id"])
    assert await speech.transcribe(b"RIFF", terms=["Dassault"]) == "Bonjour"
    form = sent[-1].body
    assert b'name="keywords[]"' in form
    assert form.count(b'name="languages[]"') == 3
    row = await _row(db_session, bound["user_id"])
    assert row.input_tokens == 100  # 4 seconds, as the daily voice limit counts them


async def test_openai_reads_a_text_aloud_over_realtime(db_session):
    asked: list[dict] = []
    ends = ["completed", "failed"]

    async def voice(line) -> None:
        asked.append(json.loads(await line.recv()))
        base = {"event_id": "e", "response_id": "r", "item_id": "i"}
        sound = base64.b64encode(b"\1\2" * 4800).decode()
        await line.send(
            json.dumps(
                {
                    **base, "type": "response.output_audio.delta", "delta": sound,
                    "output_index": 0, "content_index": 0,
                }
            )
        )  # fmt: skip
        usage = {"input_tokens": 30, "output_tokens": 12, "total_tokens": 42}
        done = {"id": "r", "status": ends.pop(0), "usage": usage}
        await line.send(
            json.dumps({"type": "response.done", "event_id": "e", "response": done})
        )

    _, _, bound = await _gateway(db_session, "openai")
    await _verify(db_session, bound["user_id"])
    async with serve(voice, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]
        client = AsyncOpenAI(api_key="k", base_url=f"http://127.0.0.1:{port}/v1")
        speech = OpenAISpeech(client=client, **bound)
        assert b"".join([s async for s in speech.speak("Are you there?")]) == (
            b"\1\2" * 4800
        )
        with pytest.raises(UpstreamUnavailable):  # broke off: never taken for the end
            [s async for s in speech.speak("Again")]
    response = asked[0]["response"]
    assert response["input"][0]["content"][0]["text"] == "Are you there?"
    assert "do not answer it" in response["instructions"]
    row = await _row(db_session, bound["user_id"])
    assert (row.input_tokens, row.output_tokens) == (30, 12)
