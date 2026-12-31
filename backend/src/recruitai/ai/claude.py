"""Claude (ADR 0097), over the official SDK. Claude makes no embeddings and no sound: the config sends
those to another vendor."""

import base64
import logging
from asyncio import wait_for
from collections.abc import AsyncGenerator, Iterator
from contextlib import contextmanager
from io import BytesIO
from typing import Any, Literal

import httpx2
from anthropic import APIError, APITimeoutError, AsyncAnthropic, transform_schema
from anthropic.types.beta import BetaMessage
from PIL import Image, ImageOps
from pydantic import ValidationError

from recruitai.ai.gateway import (
    BackendCapabilities,
    ChatEvent,
    Effort,
    GroundedAnswer,
    Part,
    Source,
    T,
    TextDelta,
    TextPart,
    ThoughtDelta,
    ToolCall,
    ToolCalls,
    ToolCallTurn,
    ToolSpec,
    Turn,
    Usage,
    UserTurn,
    effort_for,
    provider_errors,
    without_nul,
)
from recruitai.ai.metering import Meter, estimate_prompt
from recruitai.ai.text import json_text
from recruitai.ai.usage import Tenant
from recruitai.config import Settings
from recruitai.core.errors import AiBlocked, UpstreamUnavailable

logger = logging.getLogger(__name__)
_SDK_ERRORS = (APIError, httpx2.HTTPError)
MAX_TOKENS = 32_000  # the thinking counts in it; every call is streamed, so none is refused as too long
MAX_SEARCHES = 5
_IMAGE_BYTES = (
    7_000_000  # 10 MB a picture once in base64; our uploads go up to 10 MB before it
)
_PAUSES = 3  # times a long search may hand back and be continued
_CUT = frozenset({"max_tokens", "model_context_window_exceeded"})
# A thinking block is signed with all that came before it, and a turn changes its tools between two
# steps (``coach.service._rounds``): such a block is left out by the API instead of a 400.
_BINDING = "thinking-binding-controls-2026-08-01"
# These models refuse a forced call: they are told.
_MUST_CALL = "Answer this step only by calling one of your tools. Write no text yet."


def build_client(settings: Settings) -> AsyncAnthropic:
    if not settings.anthropic_api_key:
        raise UpstreamUnavailable(
            "The AI provider is not set up (ANTHROPIC_API_KEY).", code="ai_unavailable"
        )
    return AsyncAnthropic(
        api_key=settings.anthropic_api_key,
        base_url=settings.anthropic_base_url,
        max_retries=settings.ai_max_retries,
        # silence on the line, its keep-alives included: a long thought says nothing else
        timeout=httpx2.Timeout(settings.ai_call_timeout_s, connect=10),
    )


@contextmanager
def _errors() -> Iterator[None]:
    with provider_errors(*_SDK_ERRORS):
        try:
            yield
        except (APITimeoutError, httpx2.ReadTimeout) as exc:
            raise TimeoutError from exc


def _text(text: str) -> list[dict[str, Any]]:
    return [{"type": "text", "text": text}] if text.strip() else []  # empty = a 400


def _blocks(parts: list[Part]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for part in parts:
        if isinstance(part, TextPart):
            out += _text(part.text)
        elif part.mime_type.startswith("text/"):
            out += _text(part.data.decode("utf-8", errors="replace"))
        else:
            image = part.mime_type.startswith("image/")
            data, mime = part.data, part.mime_type
            if image and len(data) > _IMAGE_BYTES:
                data, mime = _smaller(data), "image/jpeg"
            out.append(
                {
                    "type": "image" if image else "document",
                    "source": {
                        "type": "base64",
                        "media_type": mime,
                        "data": base64.b64encode(data).decode("ascii"),
                    },
                }
            )
    return out


def _smaller(data: bytes) -> bytes:
    out = BytesIO()
    with Image.open(BytesIO(data)) as image:
        upright = ImageOps.exif_transpose(image).convert("RGB")
        upright.thumbnail((2500, 2500))
        upright.save(out, "JPEG", quality=90)
    return out.getvalue()


def _ask(parts: list[Part]) -> list[Any]:  # Any: mypy wants the SDK's own TypedDicts
    return [{"role": "user", "content": _blocks(parts)}]


def _messages(turns: list[Turn]) -> list[Any]:
    """A tool result has no call id of its own: results come in the order of the calls just before."""
    out: list[Any] = []
    ids: list[str] = []
    for turn in turns:
        if isinstance(turn, UserTurn):
            parts = [*turn.parts, TextPart(turn.text)]
            out.append({"role": "user", "content": _blocks(parts)})
        elif isinstance(turn, ToolCallTurn):
            out.append({"role": "assistant", "content": turn.raw})
            ids = [b.id for b in turn.raw if b.type == "tool_use"]
        else:
            results = [
                {
                    "type": "tool_result",
                    "tool_use_id": call_id,
                    "content": json_text(r.result),
                }
                for call_id, r in zip(ids, turn.results, strict=True)
            ]
            out.append({"role": "user", "content": results})
    return out


def _count(call: Meter, *messages: BetaMessage) -> None:
    """``input_tokens`` leaves out what went through the cache; a limit counts the whole prompt.
    ponytail: writing the cache costs a quarter more than reading a prompt; counted as the prompt."""
    read = sum(m.usage.cache_read_input_tokens or 0 for m in messages)
    call.count(
        input=read
        + sum(
            m.usage.input_tokens + (m.usage.cache_creation_input_tokens or 0)
            for m in messages
        ),
        output=sum(m.usage.output_tokens for m in messages),
        cached=read,
    )


def _check(message: BetaMessage, feature: str) -> None:
    """A refusal is ``AiBlocked``; an answer cut at the limit is logged (ids and counts only)."""
    if message.stop_reason == "refusal":
        raise AiBlocked()
    if message.stop_reason in _CUT:
        logger.warning(
            "ai answer cut at the output limit",
            extra={
                "feature": feature.split("@")[0],
                "model": message.model,
                "output_tokens": message.usage.output_tokens,
            },
        )


class ClaudeGateway(Tenant[AsyncAnthropic]):
    """Same per-request construction as ``GeminiGateway``."""

    def model_name(
        self, model: Literal["fast", "smart"] = "fast", feature: str | None = None
    ) -> str:
        tier: str = getattr(self._settings.provider_models["anthropic"], model)
        return self._settings.agent_model(feature, tier)

    def capabilities(self, feature: str | None = None) -> BackendCapabilities:
        return BackendCapabilities()

    def _request(
        self, system: str, feature: str, model: str, effort: Effort | None = None
    ) -> dict[str, Any]:
        return {
            "model": model,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "output_config": {
                "effort": effort_for(self._settings, feature, effort) or "low"
            },
        }

    async def generate(
        self,
        *,
        schema: type[T],
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> T:
        name = self.model_name(model, feature)
        asked = self._request(system, feature, name)
        # the limits of a field (a length, a range) are not enforced there: they become words in its
        # description, and the answer is checked here
        asked["output_config"]["format"] = {
            "type": "json_schema",
            "schema": transform_schema(schema),
        }
        async with self._tracked(feature, name) as call:
            call.prompt_estimate = estimate_prompt(system, parts)

            async def whole() -> BetaMessage:
                async with self._client.beta.messages.stream(
                    messages=_ask(parts),
                    **asked,
                ) as stream:
                    return await stream.get_final_message()

            with _errors():
                message = await wait_for(whole(), self._settings.ai_call_timeout_s)
            _count(call, message)
            _check(message, feature)
            try:
                return without_nul(schema.model_validate_json(_said(message.content)))
            except ValidationError as exc:
                raise UpstreamUnavailable(
                    "The AI provider returned an unparseable response.",
                    code="ai_response_invalid",
                ) from exc

    async def embed(
        self, texts: list[str], *, feature: str, model: str | None = None
    ) -> list[list[float]]:
        """Never reached: the index names the vendor that made it (``Settings.embed_model``)."""
        raise UpstreamUnavailable(
            "This AI provider does not embed text.", code="ai_unavailable"
        )

    async def stream(
        self,
        *,
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> AsyncGenerator[str]:
        name = self.model_name(model, feature)
        async with self._tracked(feature, name) as call:
            call.prompt_estimate = estimate_prompt(system, parts)
            with _errors():
                async with self._client.beta.messages.stream(
                    messages=_ask(parts),
                    **self._request(system, feature, name),
                ) as stream:
                    async for event in stream:
                        if event.type == "text":
                            call.received(event.text)
                            yield event.text
                    message = await stream.get_final_message()
            _count(call, message)
            _check(message, feature)

    async def converse(
        self,
        *,
        system: str,
        turns: list[Turn],
        tools: list[ToolSpec],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
        allow_tools: bool = True,
        must_call: bool = False,
        continuation: bool = False,
        effort: Effort | None = None,
    ) -> AsyncGenerator[ChatEvent]:
        name = self.model_name(model, feature)
        asked = self._request(system, feature, name, effort)
        asked["thinking"] = {
            "type": "adaptive",
            "display": "summarized",
            "block_binding": {"prefix_mismatch_behavior": "drop_block"},
        }
        messages = _messages(turns)
        if tools:
            asked["tools"] = [
                {
                    "name": t.name,
                    "description": t.description,
                    "input_schema": {"type": "object", **t.parameters},
                }
                for t in tools
            ]
            # "none" keeps the declarations (the history holds earlier calls) but forbids new ones
            asked["tool_choice"] = {"type": "auto" if allow_tools else "none"}
            # each step of the turn sends the one before again: read from the cache
            asked["cache_control"] = {"type": "ephemeral"}
            if must_call and allow_tools:
                messages[-1]["content"] += _text(_MUST_CALL)
        async with self._tracked(feature, name, continuation=continuation) as call:
            call.prompt_estimate = estimate_prompt(system, turns, tools)
            with _errors():
                # no retry of the SDK's own: the chat does it (``coach.service._converse``)
                async with self._client.with_options(
                    max_retries=0
                ).beta.messages.stream(
                    messages=messages,
                    betas=[_BINDING],
                    **asked,
                ) as stream:
                    async for event in stream:
                        if event.type == "text":
                            call.received(event.text)
                            yield TextDelta(event.text)
                        elif event.type == "thinking" and event.thinking:
                            call.received(event.thinking)
                            yield ThoughtDelta(event.thinking)
                    message = await stream.get_final_message()
            _count(call, message)
        details = message.usage.output_tokens_details
        yield Usage(
            call.input_tokens,
            call.output_tokens,
            thinking=(details.thinking_tokens if details else 0) or 0,
        )
        _check(message, feature)
        calls = [
            ToolCall(name=b.name, args=dict(b.input))
            for b in message.content
            if b.type == "tool_use"
        ]
        if calls and message.stop_reason == "tool_use":  # else a call may be cut short
            yield ToolCalls(calls=calls, raw=message.content)

    async def ground(
        self, *, query: str, system: str, feature: str, continuation: bool = True
    ) -> GroundedAnswer:
        """ponytail: a search costs $0.01 beside its tokens, not weighed (nor is Google's)."""
        name = self.model_name("smart", feature)
        messages: list[Any] = [{"role": "user", "content": query}]
        got: list[BetaMessage] = []
        async with self._tracked(feature, name, continuation=continuation) as call:
            call.prompt_estimate = estimate_prompt(system, [query])

            async def whole() -> BetaMessage:
                async with self._client.beta.messages.stream(
                    messages=messages,
                    tools=[
                        {
                            "type": "web_search_20250305",
                            "name": "web_search",
                            "max_uses": MAX_SEARCHES,
                        }
                    ],
                    **self._request(system, feature, name),
                ) as stream:
                    return await stream.get_final_message()

            with _errors():
                for _ in range(_PAUSES):
                    got.append(
                        await wait_for(whole(), self._settings.ai_call_timeout_s)
                    )
                    _count(call, *got)
                    if got[-1].stop_reason != "pause_turn":
                        break
                    messages.append({"role": "assistant", "content": got[-1].content})
            _check(got[-1], feature)
        return _grounded([b for m in got for b in m.content])


def _said(blocks: list[Any]) -> str:
    return "".join(b.text for b in blocks if b.type == "text")


def _grounded(blocks: list[Any]) -> GroundedAnswer:
    """The answer is what follows the last search; before it the model says what it will look up."""
    queries = [
        str(b.input.get("query", "")) for b in blocks if b.type == "server_tool_use"
    ]
    last = max(
        (i for i, b in enumerate(blocks) if b.type == "web_search_tool_result"),
        default=-1,
    )
    answer = [b for b in blocks[last + 1 :] if b.type == "text"]
    sources: list[Source] = []
    numbers: dict[str, int] = {}
    cited = ""
    for block in answer:
        marks: list[int] = []
        for c in block.citations or []:
            if c.type != "web_search_result_location":
                continue
            if not c.url.startswith(("https://", "http://")):
                continue
            if c.url not in numbers:
                quote = " ".join(block.text.split())[:300]
                sources.append(
                    Source(title=c.title or c.url, uri=c.url, quote=quote or None)
                )
                numbers[c.url] = len(sources)
            if numbers[c.url] not in marks:
                marks.append(numbers[c.url])
        cited += block.text + "".join(f"[{n}]" for n in marks)
    return GroundedAnswer(
        text=_said(answer).strip(),
        sources=sources,
        queries=[q for q in queries if q],
        cited=cited.strip() if sources else "",
    )
