"""``LLMGateway`` (ADR 0009, ARCHITECTURE.md §4.5): the only way any service calls a model.

``Part`` is vendor-neutral; each backend translates it. Calls are stateless (ADR 0009, 0016):
callers needing history pass it in ``parts``.
"""

import hashlib
import json
import re
from asyncio import wait_for
from collections.abc import AsyncGenerator, AsyncIterator, Callable, Iterator
from contextlib import AbstractAsyncContextManager, contextmanager
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol, TypeVar
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Provider, Settings
from recruitai.core.errors import AiBlocked, AppError, UpstreamUnavailable

T = TypeVar("T", bound=BaseModel)

# Length of every embedding (``chunks.embedding`` is ``vector(768)``): asked of the model, checked.
EMBED_DIM = 768


class QuotaExceeded(AppError):
    """Shared by every real backend (ai/gemini.py, ai/qwen.py) — the daily per-user AI
    quota (ADR 0009 item 14: cost protection must be structural, not per-backend)."""

    status_code = 429
    code = "quota_exceeded"
    default_detail = "Daily AI usage limit reached. Please try again tomorrow."


@dataclass(frozen=True)
class TextPart:
    text: str


@dataclass(frozen=True)
class FilePart:
    data: bytes
    mime_type: str
    pages: int = 1  # of a PDF: what it is estimated to weigh (``ai/metering.py``)


Part = TextPart | FilePart


@dataclass(frozen=True)
class BackendCapabilities:
    """What a backend can do for the coach: the loop offers tools only to a backend that can
    call them, and says so to the user when web research is missing (never a silent failure)."""

    function_calling: bool = True
    web_grounding: bool = True
    # files a ``UserTurn`` may carry (ADR 0073); what a model cannot see is given as text
    sees_images: bool = True
    sees_pdfs: bool = True


def provider_capabilities(
    settings: Settings, provider: Provider
) -> BackendCapabilities:
    """From settings alone. The vendors do everything; an OpenAI-compatible server needs to be
    started for tool calling (QWEN_TOOLS) and to have a vision model for images, and reads no PDF."""
    if provider != "qwen":
        return BackendCapabilities()
    return BackendCapabilities(
        function_calling=settings.qwen_tools,
        web_grounding=False,
        sees_images=bool(settings.qwen_vl_model_name),
        sees_pdfs=False,
    )


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]  # JSON Schema (an object)


@dataclass(frozen=True)
class ToolCall:
    name: str
    args: dict[str, Any]


@dataclass(frozen=True)
class ToolResult:
    name: str
    result: dict[str, Any]


# One conversation, vendor-neutral, for ``converse``. The history is rebuilt by the caller each
# turn (stateless, ADR 0009/0016); within a turn the loop appends what the model asked for.
@dataclass(frozen=True)
class UserTurn:
    text: str
    # files to look at, each with a line of text naming it; read before ``text``
    parts: tuple[Part, ...] = ()


@dataclass(frozen=True)
class ToolCallTurn:
    """The model's tool request. ``raw`` is the vendor's own message, replayed verbatim (some
    models need their signed "thought" parts returned unchanged)."""

    calls: list[ToolCall]
    raw: Any


@dataclass(frozen=True)
class ToolResultTurn:
    results: list[ToolResult]


Turn = UserTurn | ToolCallTurn | ToolResultTurn


@dataclass(frozen=True)
class TextDelta:
    text: str


@dataclass(frozen=True)
class ThoughtDelta:
    """A piece of the model's own reasoning summary, shown to the person as it arrives."""

    text: str


@dataclass(frozen=True)
class Usage:
    """What the provider counted for one model call. ``output`` is everything it produced and is
    billed, ``thinking`` included (Gemini reports the two apart: only the sum is the true output)."""

    input: int
    output: int
    thinking: int = 0


@dataclass(frozen=True)
class ToolCalls:
    calls: list[ToolCall]
    raw: Any


ChatEvent = TextDelta | ThoughtDelta | ToolCalls | Usage


Effort = Literal["low", "medium", "high"]  # how hard a model thinks before it answers


@dataclass(frozen=True)
class Source:
    title: str
    uri: str
    domain: str | None = None
    # a library passage (the chat's ``knowledge_search``): the paper, its page, the quote
    document_id: UUID | None = None
    page: int | None = None
    quote: str | None = None


@dataclass(frozen=True)
class GroundedAnswer:
    """A web-grounded answer: Google's Search Suggestion markup must be shown unmodified with it."""

    text: str
    sources: list[Source]
    queries: list[str]
    suggestions_html: str | None = None
    # ``text`` with [n] after each passage the provider tied to ``sources[n - 1]`` ("" = it did not)
    cited: str = ""


class LLMGateway(Protocol):
    def capabilities(self, feature: str | None = None) -> BackendCapabilities:
        """From settings alone: answering must not build a provider client."""
        ...

    def converse(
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
        """One model call of the coach's tool loop, streamed. ``allow_tools=False`` forces a
        plain answer; ``must_call=True`` asks for a tool call and no answer yet (a backend that cannot
        force one leaves the choice to the model). ``continuation`` marks a follow-up call of the same user turn: it is
        metered in ``ai_calls`` but not refused by the daily quota mid-turn. ``effort``: how hard to
        think (None: the backend's usual; one that cannot choose ignores it)."""
        ...

    async def ground(
        self, *, query: str, system: str, feature: str, continuation: bool = True
    ) -> GroundedAnswer:
        """One web-grounded call (Google Search). Only for backends with ``web_grounding``.
        ``continuation`` (the coach's follow-up of a turn) is not refused by the daily quota; a call
        that starts something (a flow step) passes ``False`` and is quota-checked like any other."""
        ...

    def model_name(
        self, model: Literal["fast", "smart"] = "fast", feature: str | None = None
    ) -> str:
        """The concrete model a tier resolves to, for services that store it (``fit_analyses``)."""
        ...

    async def generate(
        self,
        *,
        schema: type[T],
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> T: ...

    async def embed(
        self, texts: list[str], *, feature: str, model: str | None = None
    ) -> list[list[float]]:
        """One vector of ``EMBED_DIM`` floats per text, in order. ``model`` None:
        ``Settings.embed_model``; a stored index passes the model it was built with. One
        ``ai_calls`` row per call, however many texts; the daily quota applies."""
        ...

    def stream(
        self,
        *,
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> AsyncGenerator[str]:
        """Free text, token by token (the coach chat). Same quota and ``ai_calls`` rules as
        ``generate``; stateless too: a multi-turn caller passes the whole history in ``parts``.
        Errors before the first chunk raise as usual; no retries once streaming has begun."""
        ...


# Calls that reason before they answer (the chat, agent sessions); the rest stay quick and cheap.
THINKS = frozenset({"coach", "helper", "helper_smart", "session"})


def effort_for(
    settings: Settings, feature: str, effort: Effort | None = None
) -> Effort | None:
    """How hard this call thinks; None: as little as the vendor allows."""
    route = feature.split("@")[0]
    if route not in THINKS:
        return None
    own = settings.agents.get(route)
    return effort or (own and own.effort) or settings.ai_thinking_level


# Opens a database session of its own with a gateway bound to it: a session serves one model call at
# a time, so calls that run together each need theirs (ADR 0070).
Lane = Callable[[], AbstractAsyncContextManager[tuple[AsyncSession, LLMGateway]]]


# A refusal by the safety filter, as OpenAI, OpenAI-compatible servers and Qwen name it.
BLOCKED_CODES = frozenset(
    {
        "content_filter",
        "data_inspection_failed",
        "bio_policy",
        "misalignment_policy_violation",
        "image_content_policy_violation",
    }
)


async def in_time[R](events: AsyncIterator[R], seconds: float) -> AsyncGenerator[R]:
    """A streamed reply: each piece must arrive in time, the whole may take longer."""
    while True:
        try:
            event = await wait_for(anext(events), seconds)
        except StopAsyncIteration:
            return
        yield event


@contextmanager
def provider_errors(*sdk_errors: type[BaseException]) -> Iterator[None]:
    """Turn a provider's failures into the one clean error clients see: a timeout becomes
    ``ai_timeout`` and any of the SDK's own errors becomes ``ai_unavailable``. The message is
    fixed (SDK text could echo request content) and the cause stays chained for debugging.
    A refusal by the provider's safety filter is ``AiBlocked``, not an outage."""
    try:
        yield
    except TimeoutError as exc:
        raise UpstreamUnavailable(
            "The AI provider timed out.", code="ai_timeout"
        ) from exc
    except sdk_errors as exc:
        if getattr(exc, "code", None) in BLOCKED_CODES:
            raise AiBlocked() from exc
        raise UpstreamUnavailable(
            "The AI provider is unavailable.", code="ai_unavailable"
        ) from exc


def _strip_nul(value: Any) -> Any:
    if isinstance(value, str):
        return value.replace("\x00", "")
    if isinstance(value, list):
        return [_strip_nul(v) for v in value]
    if isinstance(value, dict):
        return {k: _strip_nul(v) for k, v in value.items()}
    return value


def without_nul[M: BaseModel](model: M) -> M:
    """Postgres JSONB cannot store ``\\u0000`` (a 500 at save time, seen once on a letter).
    A model may emit one, so drop NUL characters from a structured reply before anyone saves it."""
    if "\\u0000" not in model.model_dump_json():
        return model
    return type(model).model_validate(_strip_nul(model.model_dump()))


async def generate_retrying_invalid[M: BaseModel](
    llm: LLMGateway,
    *,
    schema: type[M],
    system: str,
    parts: list[Part],
    feature: str,
    model: Literal["fast", "smart"] = "fast",
) -> M:
    """``generate`` that retries once on unparseable output (ARCHITECTURE.md §4.5), then lets
    the same clean 503 through. Malformed output is usually a one-off sampling slip; a timeout
    is not retried (it would double the wait)."""
    try:
        return await llm.generate(
            schema=schema, system=system, parts=parts, feature=feature, model=model
        )
    except UpstreamUnavailable as exc:
        if exc.code != "ai_response_invalid":
            raise
        return await llm.generate(
            schema=schema, system=system, parts=parts, feature=feature, model=model
        )


@dataclass
class RecordedCall:
    schema: type[BaseModel] | None  # None for ``stream`` calls
    system: str
    parts: list[Part]
    feature: str
    model: Literal["fast", "smart"]


@dataclass
class FakeLLMGateway:
    """Test double (ADR 0009: "tests use a FakeLLMGateway that returns fixtures"). Queue a
    response per feature with ``queue()``; ``generate()`` pops the next one, or raises if
    none was queued — a test that forgets to queue a fixture fails loudly, not silently."""

    _fixtures: dict[str, list[BaseModel]] = field(default_factory=dict)
    _streams: dict[str, list[tuple[list[str], Exception | None]]] = field(
        default_factory=dict
    )
    calls: list[RecordedCall] = field(default_factory=list)
    caps: BackendCapabilities = field(default_factory=BackendCapabilities)
    _turns: dict[str, list[tuple[list[ChatEvent], Exception | None]]] = field(
        default_factory=dict
    )
    _grounded: list[GroundedAnswer | Exception] = field(default_factory=list)
    converse_calls: list[dict[str, Any]] = field(default_factory=list)
    ground_calls: list[str] = field(default_factory=list)
    embed_calls: list[dict[str, Any]] = field(default_factory=list)

    def capabilities(self, feature: str | None = None) -> BackendCapabilities:
        return self.caps

    def queue_turn(
        self, feature: str, events: list[ChatEvent], *, error: Exception | None = None
    ) -> None:
        """The events the next ``converse()`` for ``feature`` yields. Without one, it falls
        back to a queued ``queue_stream`` (text only), so plain replies need no change."""
        self._turns.setdefault(feature, []).append((events, error))

    def queue_ground(self, answer: GroundedAnswer | Exception) -> None:
        self._grounded.append(answer)

    async def ground(
        self, *, query: str, system: str, feature: str, continuation: bool = True
    ) -> GroundedAnswer:
        self.ground_calls.append(query)
        if not self._grounded:
            raise AssertionError("FakeLLMGateway has no queued grounded answer")
        answer = self._grounded.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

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
        self.converse_calls.append(
            {
                "turns": turns,
                "tools": tools,
                "allow_tools": allow_tools,
                "must_call": must_call,
                "system": system,
                "continuation": continuation,
                "effort": effort,
            }
        )
        queued = self._turns.get(feature)
        if queued:
            events, error = queued.pop(0)
            for event in events:
                yield event
            if error is not None:
                raise error
            return
        text_parts = [t.text for t in turns if isinstance(t, UserTurn)]
        async for chunk in self.stream(
            system=system,
            parts=[TextPart("\n".join(text_parts))],
            feature=feature,
            model=model,
        ):
            yield TextDelta(chunk)

    def model_name(
        self, model: Literal["fast", "smart"] = "fast", feature: str | None = None
    ) -> str:
        return f"fake-{model}"

    async def embed(
        self, texts: list[str], *, feature: str, model: str | None = None
    ) -> list[list[float]]:
        """Deterministic bag of words: each word counts on one hashed axis, so texts sharing
        words are close (cosine) and a search test can rank."""
        self.embed_calls.append({"texts": texts, "feature": feature, "model": model})
        out = []
        for text in texts:
            vector = [0.0] * EMBED_DIM
            for word in text.lower().split():
                digest = hashlib.sha256(word.encode()).digest()
                vector[int.from_bytes(digest[:4]) % EMBED_DIM] += 1.0
            vector[0] += 0.01  # never the zero vector (it has no cosine)
            out.append(vector)
        return out

    def queue(self, feature: str, response: BaseModel) -> None:
        self._fixtures.setdefault(feature, []).append(response)

    def queue_stream(
        self, feature: str, chunks: list[str], *, error: Exception | None = None
    ) -> None:
        """The chunks the next ``stream()`` for ``feature`` yields; ``error`` is raised after
        them, to test a failure in the middle of a reply."""
        self._streams.setdefault(feature, []).append((chunks, error))

    async def stream(
        self,
        *,
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> AsyncGenerator[str]:
        self.calls.append(
            RecordedCall(
                schema=None, system=system, parts=parts, feature=feature, model=model
            )
        )
        queued = self._streams.get(feature)
        if not queued:
            raise AssertionError(
                f"FakeLLMGateway has no queued stream for feature={feature!r}"
            )
        chunks, error = queued.pop(0)
        for chunk in chunks:
            yield chunk
        if error is not None:
            raise error

    async def generate(
        self,
        *,
        schema: type[T],
        system: str,
        parts: list[Part],
        feature: str,
        model: Literal["fast", "smart"] = "fast",
    ) -> T:
        # Vertex refuses the whole request (400) for an empty choice; so does this double.
        if '""' in re.findall(
            r'"enum": \[(?:[^\]]*, )?("")', json.dumps(schema.model_json_schema())
        ):
            raise AssertionError(f"{schema.__name__} offers an empty choice")
        self.calls.append(
            RecordedCall(
                schema=schema, system=system, parts=parts, feature=feature, model=model
            )
        )
        queued = self._fixtures.get(feature)
        if not queued:
            raise AssertionError(
                f"FakeLLMGateway has no queued response for feature={feature!r}"
            )
        response: Any = queued.pop(0)
        if not isinstance(response, schema):
            raise TypeError(
                f"queued response for feature={feature!r} is a {type(response).__name__}, "
                f"not the requested {schema.__name__}"
            )
        return response
