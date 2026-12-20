"""``GET /runs/{kind}/{id}/events``: a run's steps as server-sent events (ADR 0057)."""

import asyncio
import json
import time
from collections.abc import AsyncIterator
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.background import BackgroundTask

from recruitai.core import run_events
from recruitai.core import tools as registry
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    RateLimited,
    Unauthorized,
    problem_responses,
)
from recruitai.core.ratelimit import rate_limit
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.agents.flows import repository as flow_repo

HEARTBEAT_S = 15
# Firebase Hosting cuts a request to Cloud Run at 60 s: end cleanly before that; the client resumes
# with Last-Event-ID.
MAX_STREAM_S = 50
MAX_STREAMS_PER_ORG = 10  # open streams per process
_open: dict[UUID, int] = {}
ENDED = ("done", "failed", "cancelled")
Kind = Literal["flow", "session"]

router = APIRouter()

limit_events = rate_limit("run_events", limit=30)


async def _status(
    db: AsyncSession, org_id: UUID, kind: Kind, run_id: UUID
) -> str | None:
    """The run's status, None when this org has no such run."""
    if kind == "session":  # the work module's reader (None when its pack is not loaded)
        call = registry.Call(db, None, org_id, None, None, {"session_id": str(run_id)})
        found = await registry.read("session_status", call)
        return None if found is None else str(found["status"])
    return await flow_repo.run_status(db, org_id=org_id, run_id=run_id)


class TooManyStreams(RateLimited):
    code = "too_many_streams"
    default_detail = "Too many live views are open. Close one and try again."


async def _frames(
    db: AsyncSession,
    org_id: UUID,
    kind: Kind,
    run_id: UUID,
    seq: int,
) -> AsyncIterator[str]:
    async for frame in _loop(db, org_id, kind, run_id, seq, time.monotonic()):
        yield frame


def _release(org_id: UUID) -> None:
    """Runs when the response ends, also when the client left before the first frame (a
    generator that never started runs no ``finally``)."""
    _open[org_id] -= 1


async def _loop(
    db: AsyncSession,
    org_id: UUID,
    kind: Kind,
    run_id: UUID,
    seq: int,
    began: float,
) -> AsyncIterator[str]:
    async with run_events.watch() as wake:
        while time.monotonic() - began < MAX_STREAM_S:
            wake.clear()
            status = await _status(db, org_id, kind, run_id)
            events = await run_events.after(
                db, org_id=org_id, kind=kind, run_id=run_id, seq=seq
            )
            await db.commit()  # never sit idle in a transaction while waiting
            for e in events:
                seq = e["seq"]
                yield f"id: {seq}\ndata: {json.dumps(e)}\n\n"
                if e["type"] in ("done", "error"):
                    return
            if status is None or (status in ENDED and not events):
                return
            if events:
                continue
            try:
                await asyncio.wait_for(wake.wait(), HEARTBEAT_S)
            except TimeoutError:
                yield ": heartbeat\n\n"


@router.get(
    "/runs/{kind}/{run_id}/events",
    dependencies=[Depends(limit_events)],
    response_class=StreamingResponse,
    responses={
        **problem_responses(Unauthorized, NotFound, TooManyStreams),
        200: {
            "description": "Server-Sent Events, one per change of the run: `{seq, at, type: step | review | done | error, step: {id, title, state, tool_id, reason}}`. Resume with the `Last-Event-ID` header; a comment line every 15 s keeps the stream open. The stream ends after `done` or `error`, and after about 50 s (reconnect with `Last-Event-ID`). `kind` is `flow` (a flow run) or `session` (an agent session on a work).",
            "content": {"text/event-stream": {}},
        },
    },
)
async def run_event_stream(
    kind: Kind,
    run_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    last_event_id: Annotated[int, Header(alias="Last-Event-ID", ge=0)] = 0,
) -> StreamingResponse:
    """Watch a run live: its steps as they start, wait for you, finish or fail."""
    if await _status(db, ctx.org_id, kind, run_id) is None:
        raise NotFound("Run not found.")
    if _open.get(ctx.org_id, 0) >= MAX_STREAMS_PER_ORG:
        raise TooManyStreams()
    _open[ctx.org_id] = _open.get(ctx.org_id, 0) + 1
    return StreamingResponse(
        _frames(db, ctx.org_id, kind, run_id, last_event_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        background=BackgroundTask(_release, ctx.org_id),
    )
