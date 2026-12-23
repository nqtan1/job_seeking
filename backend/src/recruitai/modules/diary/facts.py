"""What the person did in a period (ADR 0077): dated facts read through each module's service,
org-scoped, counted by code. No model here. A source whose feature flag is off is left out;
calendar events and chats only when the person switched them on."""

from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError
from recruitai.core.tools import one_line, visible
from recruitai.modules.agents.flows import runs as flows
from recruitai.modules.applications import service as applications
from recruitai.modules.calendar import service as calendar
from recruitai.modules.coach import service as coach
from recruitai.modules.cvreview import service as cvreview
from recruitai.modules.diary import schemas as s
from recruitai.modules.documents import library
from recruitai.modules.jobs import service as jobs
from recruitai.modules.letters import service as letters
from recruitai.modules.matching import service as matching
from recruitai.modules.notes import service as notes
from recruitai.modules.todos import service as todos
from recruitai.modules.work import service as work

TITLE_MAX = 200
DUE_LIMIT = 20
EVENT_LIMIT = 250


def period_of(period: s.Period, on: date) -> tuple[date, date]:
    """First and last day of the period ``on`` is in (weeks start on Monday)."""
    if period == "day":
        return on, on
    if period == "week":
        first = on - timedelta(days=on.weekday())
        return first, first + timedelta(days=6)
    first = on.replace(day=1)
    following = (first + timedelta(days=32)).replace(day=1)
    return first, following - timedelta(days=1)


def bounds(first: date, last: date, tz: ZoneInfo) -> tuple[datetime, datetime]:
    """[start, end) in the person's zone: a day of a clock change is 23 or 25 hours long."""
    return (
        datetime.combine(first, time(0), tz),
        datetime.combine(last + timedelta(days=1), time(0), tz),
    )


@dataclass(frozen=True)
class Scope:
    db: AsyncSession
    app: Settings
    org_id: UUID
    user_id: UUID
    start: datetime
    end: datetime
    now: datetime


def _fact(
    kind: s.FactKind,
    source_id: object,
    title: str | None,
    at: datetime,
    *,
    detail: str | None = None,
    link: str | None = None,
    done: bool = True,
) -> s.DiaryFact:
    return s.DiaryFact(
        ref=f"{kind}:{source_id}",
        kind=kind,
        state="done" if done else "open",
        title=one_line(visible(title or ""))[:TITLE_MAX] or kind,
        detail=detail,
        at=at,
        link=link,
    )


async def _todos(c: Scope) -> list[s.DiaryFact]:
    rows = await todos.in_period(
        c.db, org_id=c.org_id, user_id=c.user_id, start=c.start, end=c.end
    )
    return [
        _fact(
            "todo",
            r.id,
            r.title,
            r.done_at or r.created_at,
            link=r.link or "/",
            done=r.done_at is not None,
        )
        for r in rows
    ]


async def _applications(c: Scope) -> list[s.DiaryFact]:
    out = [
        _fact("application", i, title, at, detail=status, link="/tracker")
        for i, title, status, at in await applications.changes_between(
            c.db, org_id=c.org_id, start=c.start, end=c.end
        )
    ]
    out += [
        _fact("interview", i, title, at, link="/tracker", done=at <= c.now)
        for i, title, at in await applications.interviews_between(
            c.db, org_id=c.org_id, start=c.start, end=c.end
        )
    ]
    due = await applications.due_followups(
        c.db, org_id=c.org_id, at=min(c.end, c.now), limit=DUE_LIMIT
    )
    out += [
        _fact(
            "application",
            i,
            title,
            at,
            detail="applied",  # the status of a card that waits for a follow-up
            link="/tracker",
            done=False,
        )
        for i, title, at in due
    ]
    return out


async def _made(c: Scope) -> list[s.DiaryFact]:
    """Saved offers, letters, CV reviews, fits, notes and library papers."""
    out = [
        _fact("job", i, t, a, link="/jobs")
        for i, t, _, a in await jobs.saved_between(
            c.db, org_id=c.org_id, start=c.start, end=c.end
        )
    ]
    out += [
        _fact("letter", i, t, a, link=f"/letters/{i}")
        for i, t, _, a in await letters.created_between(
            c.db, org_id=c.org_id, start=c.start, end=c.end
        )
    ]
    if c.app.cv_review_enabled:
        out += [
            _fact("cv_review", i, t, a, detail=score, link=f"/cv-review/{i}")
            for i, t, score, a in await cvreview.created_between(
                c.db, org_id=c.org_id, start=c.start, end=c.end
            )
        ]
    fits = await matching.created_between(
        c.db, org_id=c.org_id, start=c.start, end=c.end
    )
    titles = await jobs.titles_for(
        c.db, org_id=c.org_id, job_ids=list({job for _, job, *_ in fits})
    )
    out += [
        _fact(
            "fit",
            i,
            " — ".join(filter(None, titles.get(job, ("", None)))),
            a,
            detail=f"{score}/100",
            link=f"/jobs/{job}/fit",
        )
        for i, job, _, score, a in fits
    ]
    if c.app.notes_enabled:
        out += [
            _fact("note", i, t, a)
            for i, t, _, a in await notes.created_between(
                c.db, org_id=c.org_id, start=c.start, end=c.end
            )
        ]
    out += [
        _fact("paper", i, t, a, link=f"/library?doc={i}")
        for i, t, a in await library.added_between(
            c.db, org_id=c.org_id, start=c.start, end=c.end
        )
    ]
    return out


async def _agents(c: Scope) -> list[s.DiaryFact]:
    if not c.app.helpers_enabled:
        return []
    out = [
        _fact("work", i, title, at, link=f"/work/{i}")
        for i, title, _, at in await work.works_between(
            c.db, org_id=c.org_id, user_id=c.user_id, start=c.start, end=c.end
        )
    ]
    out += [
        _fact("flow_run", i, name, at, link=f"/automations/runs/{i}")
        for i, name, at in await flows.finished_between(
            c.db, org_id=c.org_id, user_id=c.user_id, start=c.start, end=c.end
        )
    ]
    return out


async def _chats(c: Scope) -> list[s.DiaryFact]:
    rows = await coach.chats_between(c.db, org_id=c.org_id, start=c.start, end=c.end)
    return [_fact("chat", i, text, at, link=f"/chat/{i}") for i, text, at in rows]


async def _events(c: Scope) -> list[s.DiaryFact]:
    """Google's events, read live. Down or not connected: none, never an error."""
    if not c.app.helpers_enabled:  # connections are part of agents
        return []
    try:
        rows = await calendar.events_between(
            c.db,
            org_id=c.org_id,
            user_id=c.user_id,
            start=c.start,
            end=c.end,
            limit=EVENT_LIMIT,
        )
    except AppError:
        return []
    return [
        _fact("event", e["id"], e["title"], e["starts_at"], done=e["ends_at"] <= c.now)
        for e in rows
    ]


Source = Callable[[Scope], Awaitable[list[s.DiaryFact]]]


async def collect(c: Scope, prefs: s.DiarySettings) -> list[s.DiaryFact]:
    await bind_org(c.db, c.org_id)
    sources: list[Source] = [_todos, _applications, _made, _agents]
    if prefs.include_calendar:
        sources.insert(0, _events)  # first: Google's client commits the session
    if prefs.include_chats:
        sources.append(_chats)
    return [fact for source in sources for fact in await source(c)]


def package(found: Iterable[s.DiaryFact]) -> s.Facts:
    """One fact per ``ref`` (a later one wins), counted, the newest ``MAX_FACTS`` kept."""
    facts = sorted({f.ref: f for f in found}.values(), key=lambda f: (f.at, f.ref))
    counts: dict[s.FactKind, int] = {}
    for f in facts:
        if f.state == "done":
            counts[f.kind] = counts.get(f.kind, 0) + 1
    left_out = max(0, len(facts) - s.MAX_FACTS)
    return s.Facts(facts=facts[left_out:], counts=counts, facts_left_out=left_out)
