"""Real Gemini backend (ADR 0009): Vertex AI in prod, API key in dev.

The daily quota is checked inside ``generate()``, never left to callers. ``feature`` is the
versioned prompt id (``cv_extract@3``): the full string is ``prompt_version``, the part before
``@`` is ``feature``.
"""

import asyncio
import logging
import random
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import AbstractAsyncContextManager, suppress
from functools import partial
from typing import Literal
from uuid import UUID

import httpx2
from google import genai
from google.genai import types
from google.genai.errors import ClientError, ServerError
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import (
    EMBED_DIM,
    BackendCapabilities,
    ChatEvent,
    Effort,
    FilePart,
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
    ToolResultTurn,
    ToolSpec,
    Turn,
    Usage,
    UserTurn,
    effort_for,
    provider_errors,
    without_nul,
)
from recruitai.ai.metering import Meter, estimate_prompt
from recruitai.ai.usage import NO_LIMIT, tracked_call
from recruitai.config import Settings
from recruitai.core.errors import AiBlocked, UpstreamUnavailable

logger = logging.getLogger(__name__)
_RETRYABLE_CODES = frozenset({429, 500, 502, 503, 504})
# What this SDK (and its HTTP layer) raises: all of it becomes a clean ``ai_unavailable``.
_SDK_ERRORS = (ClientError, ServerError, httpx2.HTTPError)
# Texts per embedding request. ponytail: Vertex's predict for gemini-embedding-001 is taken as one
# text a request (its documented limit has moved); raise it once a live batch call is verified.
_EMBED_BATCH = {"vertex": 1, "api_key": 100}


def _contents(turns: list[Turn]) -> list[types.Content]:
    out: list[types.Content] = []
    for turn in turns:
        if isinstance(turn, UserTurn):
            parts = [_to_genai_part(p) for p in (*turn.parts, TextPart(turn.text))]
            out.append(types.Content(role="user", parts=parts))
        elif isinstance(turn, ToolCallTurn):
            out.append(turn.raw)  # the model's own message, signatures included
        elif isinstance(turn, ToolResultTurn):
            out.append(
                types.Content(
                    role="user",
                    parts=[
                        types.Part.from_function_response(
                            name=r.name, response=r.result
                        )
                        for r in turn.results
                    ],
                )
            )
    return out


def build_client(settings: Settings) -> genai.Client:
    if settings.gemini_auth == "vertex":
        # left to itself the SDK takes the service account's project and the "global" location: not the EU
        if settings.env == "prod" and not (
            settings.google_cloud_project and settings.google_cloud_location
        ):
            raise UpstreamUnavailable(
                "The AI provider is not set up (GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION, "
                "or GEMINI_PAID_KEY).",
                code="ai_unavailable",
            )
        return genai.Client(
            vertexai=True,
            project=settings.google_cloud_project,
            location=settings.google_cloud_location,
        )
    # The SDK's own default is v1 since 3.0; what we send (thinking, tools, transcription) is v1beta.
    return genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )


def _model_name(
    settings: Settings, model: Literal["fast", "smart"], feature: str | None = None
) -> str:
    tier = settings.gemini_flash_lite if model == "fast" else settings.gemini_flash
    return settings.agent_model(feature, tier)


def _counted(usage: types.GenerateContentResponseUsageMetadata) -> tuple[int, int, int]:
    """(input, output, thinking) tokens of one call. Gemini reports the thinking apart from the
    answer (``candidates_token_count``), yet bills both as output: the true output is the sum."""
    thinking = usage.thoughts_token_count or 0
    return (
        usage.prompt_token_count or 0,
        (usage.candidates_token_count or 0) + thinking,
        thinking,
    )


def _count(
    call: Meter,
    usage: types.GenerateContentResponseUsageMetadata,
    *,
    pages: bool = False,
) -> None:
    # ``tool_use_prompt_token_count`` counts only with ``pages``: text Google read from pages is
    # charged as input, what its search retrieved is not (both together: counted, to be safe).
    input_tokens, output_tokens, _ = _counted(usage)
    call.count(
        input=input_tokens + ((usage.tool_use_prompt_token_count or 0) if pages else 0),
        output=output_tokens,
        cached=usage.cached_content_token_count or 0,
    )


# A step of a Work takes 5 to 40 s; some requests hang at Vertex before the first word (2026-12-25:
# 3 of 12 for 45 s, one past 120 s). Only the worker's calls: a request has no time for a second one.
STALLED_S = 60.0
_STALLS = frozenset({"session"})


def _thinking(
    settings: Settings, feature: str, *, show: bool, effort: Effort | None = None
) -> types.ThinkingConfig | None:
    level = effort_for(settings, feature, effort)
    if level is None:
        return None
    return types.ThinkingConfig(
        include_thoughts=show, thinking_level=types.ThinkingLevel(level.upper())
    )


async def retrying[R](
    settings: Settings, make: Callable[[], Awaitable[R]], *, stalls: bool = False
) -> R:
    """One provider request with a timeout, retried with backoff on transient failures.
    ``stalls``: a request still silent after ``STALLED_S`` is dropped and asked again, once."""
    if stalls and settings.ai_call_timeout_s > STALLED_S:
        with suppress(TimeoutError):
            async with asyncio.timeout(STALLED_S):
                return await retrying(settings, make)
    delay = 1.0
    for attempt in range(settings.ai_max_retries + 1):
        try:
            return await asyncio.wait_for(make(), timeout=settings.ai_call_timeout_s)
        except (ClientError, ServerError, httpx2.TransportError) as exc:
            # A dropped connection is as transient as a 503; both back off and retry.
            retryable = (
                isinstance(exc, httpx2.TransportError) or exc.code in _RETRYABLE_CODES
            )
            if not retryable or attempt == settings.ai_max_retries:
                raise
            await asyncio.sleep(delay + random.uniform(0, 0.1))
            delay *= 2
    raise AssertionError("unreachable")  # the loop always returns or raises


async def read_stream[R](
    settings: Settings,
    make: Callable[[], Awaitable[AsyncIterator[R]]],
    *,
    again: bool = True,
) -> AsyncGenerator[R]:
    """A streamed reply. Opening it and reading its first chunk are retried together: the SDK
    sends some requests only at the first read, so a 429 shows up there. Once a chunk is out,
    nothing is asked again; each later chunk must arrive in time, the whole reply may take longer.
    ``again``: not when the caller asks again itself."""

    async def first() -> tuple[AsyncIterator[R], R | None]:
        iterator = (await make()).__aiter__()
        return iterator, await anext(iterator, None)

    if again:
        iterator, chunk = await retrying(settings, first)
    else:
        iterator, chunk = await asyncio.wait_for(first(), settings.ai_call_timeout_s)
    while chunk is not None:
        yield chunk
        chunk = await asyncio.wait_for(
            anext(iterator, None), timeout=settings.ai_call_timeout_s
        )


def _warn_if_cut(
    response: types.GenerateContentResponse, call: Meter, feature: str, model: str
) -> None:
    """The answer stopped at the output limit: it is incomplete (ids and counts only)."""
    if any(
        c.finish_reason and c.finish_reason.name == "MAX_TOKENS"
        for c in response.candidates or []
    ):
        usage = response.usage_metadata
        logger.warning(
            "ai answer cut at the output limit",
            extra={
                "feature": feature.split("@")[0],
                "model": model,
                "output_tokens": _counted(usage)[1] if usage else None,
            },
        )


def _cited(text: str, meta: types.GroundingMetadata, numbers: dict[int, int]) -> str:
    """``text`` with [n] where Google says a passage rests on a source (offsets are in UTF-8 bytes).
    ``numbers``: Google's index of a source -> its number in our list."""
    marks: dict[int, set[int]] = {}
    for s in meta.grounding_supports or []:
        end = s.segment.end_index if s.segment else None
        if end is not None:
            found = {
                numbers[i] for i in s.grounding_chunk_indices or [] if i in numbers
            }
            marks.setdefault(end, set()).update(found)
    raw = text.encode()
    for end in sorted(marks, reverse=True):
        mark = "".join(f"[{n}]" for n in sorted(marks[end]))
        raw = raw[:end] + mark.encode() + raw[end:]
    return raw.decode(errors="ignore")


# Why Google's safety filter stops an answer; the other reasons are limits and faults.
_BLOCKED = frozenset({"SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"})


def _blocked(response: types.GenerateContentResponse) -> bool:
    """Whether the filter refused the question, or cut its answer."""
    feedback = response.prompt_feedback
    if feedback and isinstance(feedback.block_reason, types.BlockedReason):
        return True
    return any(
        c.finish_reason and c.finish_reason.name in _BLOCKED
        for c in response.candidates or []
    )


def _said(meta: types.GroundingMetadata | None) -> dict[int, str]:
    """For each source (Google's index), the first sentence of the answer that rests on it."""
    out: dict[int, str] = {}
    for s in (meta.grounding_supports or []) if meta else []:
        text = " ".join(((s.segment.text if s.segment else None) or "").split())
        for i in s.grounding_chunk_indices or [] if text else []:
            out.setdefault(i, text[:300])
    return out


def _to_genai_part(part: Part) -> types.Part:
    if isinstance(part, TextPart):
        return types.Part.from_text(text=part.text)
    if isinstance(part, FilePart):
        return types.Part.from_bytes(data=part.data, mime_type=part.mime_type)
    raise TypeError(f"unknown Part variant: {type(part).__name__}")


class GeminiGateway:
    """Bound to one request's tenant context at construction time — the ``LLMGateway``
    protocol itself carries no ``org_id``/``user_id``, so quota and ``ai_calls`` attribution
    live here, not in ``generate()``'s parameters."""

    def __init__(
        self,
        *,
        client: genai.Client,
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

    def _embed_client(self) -> genai.Client:
        """Embeddings come from ``embed_location``; text generation keeps its own location."""
        s = self._settings
        if s.gemini_auth != "vertex" or s.embed_location == s.google_cloud_location:
            return self._client
        return genai.Client(
            vertexai=True, project=s.google_cloud_project, location=s.embed_location
        )

    def model_name(
        self, model: Literal["fast", "smart"] = "fast", feature: str | None = None
    ) -> str:
        return _model_name(self._settings, model, feature)

    async def _call_with_retries(
        self,
        *,
        model_name: str,
        contents: list[types.Part],
        config: types.GenerateContentConfig,
        stalls: bool = False,
    ) -> types.GenerateContentResponse:
        return await retrying(
            self._settings,
            stalls=stalls,
            make=lambda: self._client.aio.models.generate_content(
                model=model_name,
                contents=contents,  # type: ignore[arg-type]  # list[Part] is a valid member of the SDK's contents union; mypy's list invariance rejects it anyway
                config=config,
            ),
        )

    def capabilities(self, feature: str | None = None) -> BackendCapabilities:
        return BackendCapabilities()  # function calling and Google Search grounding

    def _tracked(
        self, feature: str, model_name: str, *, continuation: bool = False
    ) -> AbstractAsyncContextManager[Meter]:
        return tracked_call(
            self._db,
            org_id=self._org_id,
            user_id=self._user_id,
            feature=feature,
            model=model_name,
            # A follow-up call of a turn the user already started is counted, not refused.
            quota=NO_LIMIT if continuation else self._settings.ai_daily_quota_per_user,
        )

    async def generate(
        self,
        *,
        schema: type[T],
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> T:
        model_name = _model_name(self._settings, model, feature)
        config = types.GenerateContentConfig(
            system_instruction=system,
            response_mime_type="application/json",
            response_schema=schema,
            thinking_config=_thinking(self._settings, feature, show=False),
        )
        async with self._tracked(feature, model_name) as call:
            call.prompt_estimate = estimate_prompt(system, parts)
            with provider_errors(*_SDK_ERRORS):
                response = await self._call_with_retries(
                    model_name=model_name,
                    contents=[_to_genai_part(p) for p in parts],
                    config=config,
                    stalls=feature.split("@")[0] in _STALLS,
                )
            usage = response.usage_metadata
            if usage is not None:
                _count(call, usage)
            else:
                call.received(response.text or "")
            if _blocked(response):
                raise AiBlocked()
            parsed = response.parsed
            if not isinstance(parsed, schema):
                # The model failed to honor response_schema: an upstream failure, not a
                # caller bug (a bare exception would surface as an unhandled 500).
                raise UpstreamUnavailable(
                    "The AI provider returned an unparseable response.",
                    code="ai_response_invalid",
                )
            return without_nul(parsed)

    async def embed(
        self, texts: list[str], *, feature: str, model: str | None = None
    ) -> list[list[float]]:
        model_name = model or self._settings.embed_model
        size = _EMBED_BATCH[self._settings.gemini_auth]
        config = types.EmbedContentConfig(output_dimensionality=EMBED_DIM)
        vectors: list[list[float]] = []
        client = self._embed_client()
        async with self._tracked(feature, model_name) as call:
            call.prompt_estimate = estimate_prompt("", texts)
            counted: list[float | None] = []
            with provider_errors(*_SDK_ERRORS):
                for i in range(0, len(texts), size):
                    batch: list[types.ContentUnion] = [*texts[i : i + size]]
                    response = await retrying(
                        self._settings,
                        partial(
                            client.aio.models.embed_content,
                            model=model_name,
                            contents=batch,
                            config=config,
                        ),
                    )
                    for e in response.embeddings or []:
                        vectors.append(list(e.values or []))
                        stats = e.statistics  # Vertex only
                        counted.append(stats.token_count if stats else None)
                    if None not in counted:
                        call.count(input=int(sum(filter(None, counted))), output=0)
            if len(vectors) != len(texts) or any(len(v) != EMBED_DIM for v in vectors):
                raise UpstreamUnavailable(
                    "The AI provider returned an unparseable response.",
                    code="ai_response_invalid",
                )
        return vectors

    async def stream(
        self,
        *,
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> AsyncGenerator[str]:
        model_name = _model_name(self._settings, model, feature)
        async with self._tracked(feature, model_name) as call:
            call.prompt_estimate = estimate_prompt(system, parts)
            with provider_errors(*_SDK_ERRORS):
                async for chunk in read_stream(
                    self._settings,
                    lambda: self._client.aio.models.generate_content_stream(
                        model=model_name,
                        contents=[_to_genai_part(p) for p in parts],  # type: ignore[arg-type]  # list invariance, as in _call_with_retries
                        config=types.GenerateContentConfig(system_instruction=system),
                    ),
                ):
                    if chunk.usage_metadata is not None:
                        _count(call, chunk.usage_metadata)
                    if chunk.text:
                        call.received(chunk.text)
                        yield chunk.text
                    if _blocked(chunk):
                        raise AiBlocked()
                    _warn_if_cut(chunk, call, feature, model_name)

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
        model_name = _model_name(self._settings, model, feature)
        declarations = [
            types.FunctionDeclaration(
                name=t.name,
                description=t.description,
                parameters_json_schema=t.parameters,
            )
            for t in tools
        ]
        config = types.GenerateContentConfig(
            system_instruction=system,
            thinking_config=_thinking(
                self._settings, feature, show=True, effort=effort
            ),
            tools=[types.Tool(function_declarations=declarations)]
            if declarations
            else None,
            automatic_function_calling=types.AutomaticFunctionCallingConfig(
                disable=True
            ),
            # NONE keeps the declarations (the history holds earlier calls) but forbids new ones;
            # ANY: a call, never text.
            tool_config=types.ToolConfig(
                function_calling_config=types.FunctionCallingConfig(
                    mode=types.FunctionCallingConfigMode.ANY
                    if allow_tools
                    else types.FunctionCallingConfigMode.NONE
                )
            )
            if declarations and (must_call or not allow_tools)
            else None,
        )
        async with self._tracked(
            feature, model_name, continuation=continuation
        ) as call:
            call.prompt_estimate = estimate_prompt(system, turns, tools)
            with provider_errors(*_SDK_ERRORS):
                parts: list[types.Part] = []
                calls: list[ToolCall] = []
                counted: tuple[int, int, int] | None = None
                blocked = False
                async for chunk in read_stream(
                    self._settings,
                    lambda: self._client.aio.models.generate_content_stream(
                        model=model_name,
                        contents=_contents(turns),
                        config=config,
                    ),
                    again=False,  # the chat does (``coach.service._converse``), for every vendor
                ):
                    if chunk.usage_metadata is not None:
                        counted = _counted(chunk.usage_metadata)
                        _count(call, chunk.usage_metadata)
                    blocked = blocked or _blocked(chunk)
                    _warn_if_cut(chunk, call, feature, model_name)
                    candidate = chunk.candidates[0] if chunk.candidates else None
                    for part in (
                        (candidate.content.parts or [])
                        if candidate and candidate.content
                        else []
                    ):
                        parts.append(part)
                        call.received(part.text or "")
                        if part.function_call is not None:
                            calls.append(
                                ToolCall(
                                    name=part.function_call.name or "",
                                    args=dict(part.function_call.args or {}),
                                )
                            )
                        elif part.text and part.thought:
                            yield ThoughtDelta(part.text)
                        elif part.text:
                            yield TextDelta(part.text)
        if counted:
            yield Usage(*counted[:2], thinking=counted[2])
        if blocked:
            raise AiBlocked()
        if calls:
            yield ToolCalls(calls=calls, raw=types.Content(role="model", parts=parts))

    async def ground(
        self, *, query: str, system: str, feature: str, continuation: bool = True
    ) -> GroundedAnswer:
        model_name = _model_name(self._settings, "smart", feature)
        reads = (
            self._settings.page_reader_enabled
        )  # the pages it found, by Google (0086)
        config = types.GenerateContentConfig(
            system_instruction=system,
            tools=[
                types.Tool(google_search=types.GoogleSearch()),
                *([types.Tool(url_context=types.UrlContext())] if reads else []),
            ],
        )
        async with self._tracked(
            feature, model_name, continuation=continuation
        ) as call:
            call.prompt_estimate = estimate_prompt(system, [query])
            with provider_errors(*_SDK_ERRORS):
                response = await self._call_with_retries(
                    model_name=model_name,
                    contents=[types.Part.from_text(text=query)],
                    config=config,
                )
            usage = response.usage_metadata
            if usage is not None:
                _count(call, usage, pages=reads)
            else:
                call.received(response.text or "")
            if _blocked(response):
                raise AiBlocked()
        candidate = response.candidates[0] if response.candidates else None
        meta = candidate.grounding_metadata if candidate else None
        sources: list[Source] = []
        numbers: dict[int, int] = {}
        said = _said(meta)
        for i, chunk in enumerate((meta.grounding_chunks or []) if meta else []):
            web = chunk.web
            if (
                web is not None
                and web.uri
                and web.uri.startswith(("https://", "http://"))
            ):
                sources.append(
                    Source(
                        title=web.title or web.domain or web.uri,
                        uri=web.uri,
                        domain=web.domain,
                        quote=said.get(i),
                    )
                )
                numbers[i] = len(sources)
        entry = meta.search_entry_point if meta else None
        return GroundedAnswer(
            text=(response.text or "").strip(),
            sources=sources,
            queries=list(meta.web_search_queries or []) if meta else [],
            suggestions_html=entry.rendered_content if entry else None,
            cited=_cited(response.text or "", meta, numbers).strip() if meta else "",
        )
