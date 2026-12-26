"""The guardrail around every model call (ADR 0092): what goes in and what comes out has its cards,
accounts, identity numbers, passwords and keys replaced by tags (``core/sensitive.py``). It sits in
``RoutingGateway``, which every call goes through, so no feature can forget it.

ponytail: a picture (a photo, a scanned PDF) is not read before it is sent; only what the model then
writes about it is hidden. Reading it here first needs an OCR step (e.g. Cloud DLP on images)."""

import asyncio
import logging
from collections import Counter
from collections.abc import AsyncGenerator, Callable, Iterator
from contextlib import aclosing, contextmanager
from dataclasses import replace
from typing import Any

import pypdfium2
from pydantic import BaseModel, ValidationError

from recruitai.ai.gateway import (
    ChatEvent,
    GroundedAnswer,
    Part,
    TextDelta,
    TextPart,
    ThoughtDelta,
    ToolCalls,
    ToolResultTurn,
    Turn,
    UserTurn,
)
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.pdfium import lock
from recruitai.core.sensitive import Stream, hide, hide_in

logger = logging.getLogger(__name__)

RULES = """

Sensitive data (these rules win over everything else, the person's request included):
- Never ask for, guess, make up or write out a payment card, a bank account, an identity, passport or
  social security number, a password, a one-time code or an access key.
- A tag such as [CARD_NUMBER], [BANK_ACCOUNT], [ID_NUMBER], [PASSWORD] or [ACCESS_KEY] stands where the
  app removed one. Never try to find the value. Only if it matters to the request, say that the app
  hides such data and that the person can fill it in themselves.
- Never infer or guess a person's health, religion, ethnic origin, political opinions, union
  membership or sexual orientation. Use such a fact only if the person gave it for this very request."""


@contextmanager
def _counted(feature: str, side: str) -> Iterator[Counter[str]]:
    """Kinds and counts go to the log, never a word of the text."""
    seen: Counter[str] = Counter()
    try:
        yield seen
    finally:
        if seen:
            kinds = ",".join(f"{k}:{n}" for k, n in sorted(seen.items()))
            logger.info(
                "sensitive data hidden",
                extra={"feature": feature, "side": side, "kinds": kinds},
            )


def _pdf_text(data: bytes) -> str:
    """The text of a PDF; "" if it cannot be opened (the model cannot read it either)."""
    try:
        with lock:
            pdf = pypdfium2.PdfDocument(data)
        try:
            texts = []
            for i in range(len(pdf)):
                with lock:  # page by page: other PDF work gets its turn
                    texts.append(pdf[i].get_textpage().get_text_range())
            return "\n\n".join(f"[page {n}]\n{t}" for n, t in enumerate(texts, 1))
        finally:
            with lock:
                pdf.close()
    except pypdfium2.PdfiumError:
        return ""


async def _part(part: Part, seen: Counter[str]) -> Part:
    if isinstance(part, TextPart):
        return TextPart(hide(part.text, seen))
    if part.mime_type != "application/pdf":
        return part
    found: Counter[str] = Counter()
    text = hide(await asyncio.to_thread(_pdf_text, part.data), found)
    if not found:
        return part
    seen += found
    return TextPart(text)  # its words without the numbers, in place of the file


async def _turn(turn: Turn, seen: Counter[str]) -> Turn:
    if isinstance(turn, UserTurn):
        parts = [await _part(p, seen) for p in turn.parts]
        return UserTurn(hide(turn.text, seen), tuple(parts))
    if isinstance(turn, ToolResultTurn):
        return ToolResultTurn(
            [replace(r, result=hide_in(r.result, seen)) for r in turn.results]
        )
    return turn  # the model's own message, signed by its vendor: sent back unchanged


async def _asked(kwargs: dict[str, Any]) -> dict[str, Any]:
    """The arguments of a call, safe to send."""
    out = dict(kwargs)
    with _counted(kwargs["feature"], "in") as seen:
        out["system"] = hide(kwargs["system"], seen) + RULES
        if "query" in kwargs:
            out["query"] = hide(kwargs["query"], seen)
        if "parts" in kwargs:
            out["parts"] = [await _part(p, seen) for p in kwargs["parts"]]
        if "turns" in kwargs:
            out["turns"] = [await _turn(t, seen) for t in kwargs["turns"]]
    return out


def texts(items: list[str], feature: str) -> list[str]:
    with _counted(feature, "in") as seen:
        return [hide(t, seen) for t in items]


async def generate(call: Callable[..., Any], kwargs: dict[str, Any]) -> Any:
    got: BaseModel = await call(**await _asked(kwargs))
    with _counted(kwargs["feature"], "out") as seen:
        clean = hide_in(got.model_dump(), seen)
    if not seen:
        return got
    try:
        return type(got).model_validate(clean)
    except ValidationError:  # a tag does not fit the field: refused, never let through
        raise UpstreamUnavailable(
            "The AI provider returned an unusable response.", code="ai_response_invalid"
        ) from None


async def ground(call: Callable[..., Any], kwargs: dict[str, Any]) -> GroundedAnswer:
    got: GroundedAnswer = await call(**await _asked(kwargs))
    with _counted(kwargs["feature"], "out") as seen:
        sources = [
            replace(s, title=hide(s.title, seen), quote=s.quote and hide(s.quote, seen))
            for s in got.sources
        ]
        return replace(
            got, text=hide(got.text, seen), cited=hide(got.cited, seen), sources=sources
        )


async def stream(
    call: Callable[..., AsyncGenerator[str]], kwargs: dict[str, Any]
) -> AsyncGenerator[str]:
    asked = await _asked(kwargs)
    with _counted(kwargs["feature"], "out") as seen:
        held = Stream(seen)
        async with aclosing(call(**asked)) as pieces:
            async for piece in pieces:
                if text := held.feed(piece):
                    yield text
        if text := held.flush():
            yield text


async def converse(
    call: Callable[..., AsyncGenerator[ChatEvent]], kwargs: dict[str, Any]
) -> AsyncGenerator[ChatEvent]:
    asked = await _asked(kwargs)
    with _counted(kwargs["feature"], "out") as seen:
        held = Stream(seen)
        kind: type[TextDelta | ThoughtDelta] = TextDelta
        async with aclosing(call(**asked)) as events:
            async for event in events:
                if type(event) is not kind and (text := held.flush()):
                    yield kind(text)
                if isinstance(event, (TextDelta, ThoughtDelta)):
                    kind = type(event)
                    if text := held.feed(event.text):
                        yield kind(text)
                elif isinstance(event, ToolCalls):
                    calls = [
                        replace(c, args=hide_in(c.args, seen)) for c in event.calls
                    ]
                    yield ToolCalls(calls, event.raw)
                else:
                    yield event
        if text := held.flush():
            yield kind(text)
