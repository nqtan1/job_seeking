"""One event shape for what happens inside an agent step: plan, tool calls, answer (ADR 0045).
Ids, status, error code, timing, and for a tool call a plain-text ``detail`` of at most 300 chars
(its inputs when running, the start of its answer when done), and a web search's Google Search
Suggestions markup: untrusted, exported and deleted with the run, never logged."""

import time
from collections.abc import Awaitable, Callable
from typing import Literal

from pydantic import BaseModel


class StepEvent(BaseModel):
    at: float  # seconds since the run started, rounded to the millisecond
    kind: Literal["plan", "tool", "answer"]
    tool: str | None = None
    status: Literal["running", "done", "error"]
    code: str | None = None
    ms: int | None = None
    detail: str | None = None
    # a grounded web search's Google Search Suggestions (``tools.SUGGESTIONS``), on its "done"
    search_suggestions_html: str | None = None


OnEvent = Callable[[StepEvent], Awaitable[None]] | None


class Emitter:
    """Stamps events with the time since it was made; a no-op without a callback."""

    def __init__(self, on_event: OnEvent) -> None:
        self._on = on_event
        self._t0 = time.monotonic()

    async def __call__(
        self,
        kind: Literal["plan", "tool", "answer"],
        status: Literal["running", "done", "error"],
        *,
        tool: str | None = None,
        code: str | None = None,
        since: float | None = None,
        detail: str | None = None,
        search_suggestions_html: str | None = None,
    ) -> float:
        """Sends one event; ``since`` (a value this returned) fills ``ms``. Returns now."""
        now = time.monotonic()
        if self._on is not None:
            await self._on(
                StepEvent(
                    at=round(now - self._t0, 3),
                    kind=kind,
                    tool=tool,
                    status=status,
                    code=code,
                    ms=None if since is None else int((now - since) * 1000),
                    detail=detail,
                    search_suggestions_html=search_suggestions_html,
                )
            )
        return now
