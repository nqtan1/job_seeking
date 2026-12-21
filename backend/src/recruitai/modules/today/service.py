"""The Today brief (Daybook B14): what needs the person, what runs now, what came in, and what is
next on the calendar; every line carries the link that opens exactly its thing.

Read-only: no table, no AI call. Each source is read through its module's ``service.py`` in one
query (the whole brief stays within six). Calendar blocks and the person's own Google events (ADR 0064) come from the ``calendar_next``
reader (registered by the calendar module, card B13); unregistered, the calendar part is empty."""

from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings
from recruitai.core import tools as registry
from recruitai.modules.agents.flows import runs as flows
from recruitai.modules.results import service as results
from recruitai.modules.work import service as work

LIVE_READ = 20  # newest live sessions, and live runs, read per brief
RESULTS_SHOWN = 5
RESULTS_WINDOW = timedelta(days=7)  # older results are not news
CALENDAR_SHOWN = 5
CALENDAR_SOURCE = "calendar_next"

Route = Literal["work", "flow_run", "result", "calendar"]
ItemKind = Literal[
    "session_review",
    "flow_review",
    "work_running",
    "flow_running",
    "result",
    "calendar_block",
]


class Link(BaseModel):
    """Where a line leads: the screen and the ids that open exactly this thing (a work with its
    session and step, a flow run with its review step, a result, a calendar block)."""

    route: Route
    ids: dict[str, UUID]


class TodayItem(BaseModel):
    kind: ItemKind
    title: str
    detail: str = ""
    at: datetime  # started, waiting since, came in, or starts
    expires_at: datetime | None = None  # a review left undone is cancelled then
    ends_at: datetime | None = None  # a calendar block's end
    link: Link


class TodayOut(BaseModel):
    needs_you: list[TodayItem]
    running: list[TodayItem]
    results: list[TodayItem]
    calendar: list[TodayItem]


class CalendarBlock(BaseModel):
    """One block as the ``calendar_next`` reader returns it, in a list under ``blocks``: the
    person's next blocks, soonest first."""

    id: UUID
    title: str
    starts_at: datetime
    ends_at: datetime
    work_id: UUID | None = None


class CalendarEvent(BaseModel):
    """One of the person's own Google events, as the reader returns it under ``events``."""

    id: str
    title: str
    starts_at: datetime
    ends_at: datetime


def _link(route: Route, **ids: UUID | None) -> Link:
    return Link(route=route, ids={k: v for k, v in ids.items() if v is not None})


async def _sessions(
    db: AsyncSession, org_id: UUID, user_id: UUID, role: str
) -> tuple[list[TodayItem], list[TodayItem]]:
    rows = await work.live_sessions(
        db, org_id=org_id, user_id=user_id, role=role, limit=LIVE_READ
    )
    needs, running = [], []
    for work_id, title, session_id, status, at, step_id, tool in rows:
        if status == "running":
            link = _link("work", work_id=work_id, session_id=session_id)
            running.append(
                TodayItem(kind="work_running", title=title, at=at, link=link)
            )
        elif step_id is not None:  # a waiting session without its step is mid-change
            link = _link(
                "work", work_id=work_id, session_id=session_id, step_id=step_id
            )
            needs.append(
                TodayItem(
                    kind="session_review",
                    title=title,
                    detail=tool or "",
                    at=at,
                    link=link,
                )
            )
    return needs, running


async def _runs(
    db: AsyncSession, org_id: UUID
) -> tuple[list[TodayItem], list[TodayItem]]:
    needs, running = [], []
    for run_id, flow_id, name, status, at, expires, node in await flows.live_runs(
        db, org_id=org_id, limit=LIVE_READ
    ):
        if status == "running":
            link = _link("flow_run", run_id=run_id, flow_id=flow_id)
            running.append(TodayItem(kind="flow_running", title=name, at=at, link=link))
        elif node is not None:
            link = _link("flow_run", run_id=run_id, flow_id=flow_id, node_id=node)
            needs.append(
                TodayItem(
                    kind="flow_review", title=name, at=at, expires_at=expires, link=link
                )
            )
    return needs, running


async def _results(
    db: AsyncSession, settings: Settings, org_id: UUID, now: datetime
) -> list[TodayItem]:
    """The newest flow results of the results library (the things that came in by themselves)."""
    if not settings.results_enabled:
        return []
    rows = await results.items(
        db, settings, org_id=org_id, folder="flow_runs", flow_id=None, before=None,
        limit=RESULTS_SHOWN,
    )  # fmt: skip
    return [
        TodayItem(
            kind="result",
            title=r.title,
            detail=r.subtitle,
            at=r.created_at,
            link=_link("result", result_id=r.id),
        )
        for r in rows
        if r.created_at >= now - RESULTS_WINDOW
    ]


async def _calendar(db: AsyncSession, org_id: UUID, user_id: UUID) -> list[TodayItem]:
    call = registry.Call(
        db=db, llm=None, org_id=org_id, user_id=user_id, job_id=None,
        values={"limit": str(CALENDAR_SHOWN)},
    )  # fmt: skip
    raw = await registry.read(CALENDAR_SOURCE, call) or {}
    blocks = [CalendarBlock.model_validate(b) for b in raw.get("blocks", [])]
    written = {b.id.hex for b in blocks}  # a block already in Google is shown once
    items = [
        TodayItem(
            kind="calendar_block",
            title=b.title,
            at=b.starts_at,
            ends_at=b.ends_at,
            link=_link("calendar", block_id=b.id, work_id=b.work_id),
        )
        for b in blocks
    ]
    items += [
        TodayItem(
            kind="calendar_block",
            title=e.title,
            at=e.starts_at,
            ends_at=e.ends_at,
            link=_link("calendar"),
        )
        for e in map(CalendarEvent.model_validate, raw.get("events", []))
        if e.id not in written
    ]
    return sorted(items, key=lambda i: i.at)[:CALENDAR_SHOWN]


async def brief(
    db: AsyncSession, settings: Settings, *, org_id: UUID, user_id: UUID, role: str
) -> TodayOut:
    """Needs-you lines first by the soonest expiry, then the oldest wait. A waiting work session
    shows to its person and the owners only; flow reviews are the org's, like the runs."""
    now = datetime.now(UTC)
    needs, running = await _sessions(db, org_id, user_id, role)
    if settings.helpers_enabled:
        run_needs, run_running = await _runs(db, org_id)
        needs += run_needs
        running += run_running
    needs.sort(key=lambda i: (i.expires_at or datetime.max.replace(tzinfo=UTC), i.at))
    running.sort(key=lambda i: i.at, reverse=True)
    return TodayOut(
        needs_you=needs,
        running=running,
        results=await _results(db, settings, org_id, now),
        calendar=await _calendar(db, org_id, user_id),
    )
