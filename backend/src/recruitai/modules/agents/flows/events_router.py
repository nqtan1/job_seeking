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

from recruitai.core import run_events
from recruitai.core.db import get_db
from recruitai.core.errors import NotFound, Unauthorized, problem_responses
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.agents.flows import repository as flow_repo

HEARTBEAT_S = 15
# Firebase Hosting cuts a request to Cloud Run at 60 s: end cleanly before that; the client resumes
# with Last-Event-ID.
MAX_STREAM_S = 50
ENDED = ("done", "failed", "cancelled")

router = APIRouter()


async def _frames(
    db: AsyncSession,
    org_id: UUID,
    kind: Literal["flow", "session"],
    run_id: UUID,
    seq: int,
) -> AsyncIterator[str]:
    began = time.monotonic()
    async with run_events.watch() as wake:
        while time.monotonic() - began < MAX_STREAM_S:
            wake.clear()
            status = await flow_repo.run_status(db, org_id=org_id, run_id=run_id)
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
    response_class=StreamingResponse,
    responses={
        **problem_responses(Unauthorized, NotFound),
        200: {
            "description": "Server-Sent Events, one per change of the run: `{seq, at, type: step | review | done | error, step: {id, title, state, tool_id, reason}}`. Resume with the `Last-Event-ID` header; a comment line every 15 s keeps the stream open. The stream ends after `done` or `error`, and after about 50 s (reconnect with `Last-Event-ID`). `kind` is `flow` or `session`; a session is not found until agent sessions exist.",
            "content": {"text/event-stream": {}},
        },
    },
)
async def run_event_stream(
    kind: Literal["flow", "session"],
    run_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    last_event_id: Annotated[int, Header(alias="Last-Event-ID", ge=0)] = 0,
) -> StreamingResponse:
    """Watch a run live: its steps as they start, wait for you, finish or fail."""
    # agent sessions arrive with B6: until then only flows are found
    if kind != "flow" or (
        await flow_repo.run_status(db, org_id=ctx.org_id, run_id=run_id) is None
    ):
        raise NotFound("Run not found.")
    return StreamingResponse(
        _frames(db, ctx.org_id, kind, run_id, last_event_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
