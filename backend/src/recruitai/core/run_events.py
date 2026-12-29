"""Live run events (ADR 0057): one row per change of a run's steps, written in the same
transaction as the change, announced with ``NOTIFY`` (the event id only, never text) and read by the
SSE route. Row-level security (ADR 0055): every function binds the org first. Ids, states and
reason codes only; a step title is a tool or node type, never user text."""

import asyncio
import contextlib
import logging
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Any

import psycopg
from sqlalchemy import (
    BigInteger,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    String,
    func,
    insert,
    select,
    text,
    update,
)
from sqlalchemy import delete as sql_delete
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.config import get_settings
from recruitai.core.db import Base, bind_org, database_url
from recruitai.core.tasks import _IamConnection

logger = logging.getLogger(__name__)

CHANNEL = "run_events"
BATCH = 100
MAX_RETRY_S = 30.0


class RunEvent(Base):
    __tablename__ = "run_events"
    __table_args__ = (
        Index("ix_run_events_org_id", "org_id"),
        Index("ix_run_events_kind_run_id_id", "kind", "run_id", "id"),
        Index("ix_run_events_at", "at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)  # the seq
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(8), nullable=False)  # flow | session
    run_id: Mapped[uuid.UUID] = mapped_column(nullable=False)
    type: Mapped[str] = mapped_column(
        String(8), nullable=False
    )  # step|review|done|error
    step: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


def step_payload(
    step: uuid.UUID,
    *,
    title: str,
    state: str,
    tool: str | None = None,
    node: uuid.UUID | None = None,
    reason: str | None = None,
    thought: str = "",
    todo: list[dict[str, Any]] | None = None,
    agents: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """An event's ``step`` in the wire shape of the contract (01-contracts §4): ``step`` is the
    step's id (the run's for its end), ``node`` its graph node (a flow's only). ``thought``: the
    model's reasoning for this step, only when it gave one (an agent session's). ``todo``: the
    session's whole to-do list, only when this step changed it. ``agents``: those that
    share the step, with where each stands."""
    return {
        **({"thought": thought} if thought else {}),
        **({"todo": todo} if todo else {}),
        **({"agents": agents} if agents else {}),
        "id": str(step),
        "node_id": None if node is None else str(node),
        "title": title,
        "state": state,
        "tool_id": tool,
        "reason": reason or "ok",
    }


async def emit(
    db: AsyncSession,
    *,
    org_id: uuid.UUID,
    run_id: uuid.UUID,
    event_type: str,
    step: dict[str, Any],
    kind: str = "flow",
) -> int:
    """Append one event and announce its id. Delivered to listeners when the caller commits."""
    await bind_org(db, org_id)
    seq = (
        await db.execute(
            insert(RunEvent)
            .values(org_id=org_id, kind=kind, run_id=run_id, type=event_type, step=step)
            .returning(RunEvent.id)
        )
    ).scalar_one()
    await db.execute(text("SELECT pg_notify(:c, :p)"), {"c": CHANNEL, "p": str(seq)})
    return int(seq)


async def reopen(
    db: AsyncSession, *, org_id: uuid.UUID, kind: str, run_id: uuid.UUID
) -> None:
    """A failed run goes on: its end becomes the end of a step, or whoever watches it would stop there."""
    await bind_org(db, org_id)
    await db.execute(
        update(RunEvent)
        .where(
            RunEvent.org_id == org_id,
            RunEvent.kind == kind,
            RunEvent.run_id == run_id,
            RunEvent.type == "error",
        )
        .values(type="step")
    )


async def after(
    db: AsyncSession, *, org_id: uuid.UUID, kind: str, run_id: uuid.UUID, seq: int
) -> list[dict[str, Any]]:
    """The run's events after ``seq``, oldest first, in the wire shape of the contract."""
    await bind_org(db, org_id)
    rows = await db.execute(
        select(RunEvent)
        .where(
            RunEvent.org_id == org_id,
            RunEvent.kind == kind,
            RunEvent.run_id == run_id,
            RunEvent.id > seq,
        )
        .order_by(RunEvent.id)
        .limit(BATCH)
    )
    return [
        {"seq": e.id, "at": e.at.isoformat(), "type": e.type, "step": e.step}
        for e in rows.scalars()
    ]


async def export_rows(db: AsyncSession, *, org_id: uuid.UUID) -> list[RunEvent]:
    await bind_org(db, org_id)
    rows = await db.execute(select(RunEvent).where(RunEvent.org_id == org_id))
    return list(rows.scalars())


async def sweep(db: AsyncSession, *, cutoff: datetime) -> int:
    """Retention (30 days) across every org: the privacy sweep has lifted the org filter first."""
    gone = await db.execute(sql_delete(RunEvent).where(RunEvent.at < cutoff))
    return int(getattr(gone, "rowcount", 0) or 0)


# One LISTEN connection per API process, shared by every open stream; open only while a stream is.
# ponytail: a notification wakes every stream, each re-reads its own run; add a per-run map if
# streams per process ever reach the hundreds.
class _Hub:
    def __init__(self) -> None:
        self.waiters: set[asyncio.Event] = set()
        self.ready = asyncio.Event()
        self.task: asyncio.Task[None] | None = None

    def wake_all(self) -> None:
        for w in self.waiters:
            w.set()

    async def listen(self) -> None:
        """Hold the LISTEN connection; when it dies, wait (1 s doubling to 30 s) and listen again.
        Meanwhile streams re-read on their heartbeat timer."""
        settings = get_settings()
        conninfo = (
            database_url(settings)
            .set(drivername="postgresql")
            .render_as_string(hide_password=False)
        )
        connect = (
            _IamConnection.connect
            if settings.db_iam_auth
            else psycopg.AsyncConnection.connect
        )
        delay = 1.0
        while True:
            try:
                async with await connect(conninfo, autocommit=True) as conn:
                    await conn.execute(f"LISTEN {CHANNEL}")
                    delay = 1.0
                    self.ready.set()
                    self.wake_all()  # events announced while we were away
                    async for _ in conn.notifies():
                        self.wake_all()
                error_type = None  # the server ended the notifications
            except (psycopg.Error, OSError) as exc:
                error_type = type(exc).__name__
            logger.error("run event listener stopped", extra={"error_type": error_type})
            self.ready.set()  # never hold a new stream back on a dead listener
            await asyncio.sleep(delay)
            delay = min(delay * 2, MAX_RETRY_S)


_hub: _Hub | None = None


@asynccontextmanager
async def watch() -> AsyncIterator[asyncio.Event]:
    """An event that is set whenever any run event is announced. Subscribe, then read the table:
    nothing announced after the subscription is missed."""
    global _hub
    if _hub is None:
        _hub = _Hub()
        _hub.task = asyncio.create_task(_hub.listen())
    hub = _hub
    wake = asyncio.Event()
    hub.waiters.add(wake)
    try:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(hub.ready.wait(), 5)
        yield wake
    finally:
        hub.waiters.discard(wake)
        if not hub.waiters:
            _hub = None
            if hub.task is not None:
                hub.task.cancel()
