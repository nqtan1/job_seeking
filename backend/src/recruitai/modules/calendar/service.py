"""Calendar blocks (Daybook B13): plan a week of tasks into the free time of the person's Google
Calendar (blocks stay ``proposed``, inside the app), then write chosen blocks to Google.

Writing is safe to repeat: a block already ``written`` is skipped, and Google's event id is the
block's id, so Google itself refuses a second copy (409). Nothing that overlaps the person's busy
time is ever written: the time is checked again just before. Logs carry ids and counts only,
never titles or calendar ids."""

import re
import time as clock
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta, tzinfo
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.core.export import rows_as_dicts
from recruitai.core.tools import ToolFailed, one_line
from recruitai.modules.agents.connections import google
from recruitai.modules.calendar import repository as repo
from recruitai.modules.calendar.models import CalendarBlock

DAYS = 7  # a week from now
DAY_HOURS = (time(9), time(18))  # local working hours, Monday to Friday
STEP = timedelta(minutes=15)  # blocks start on a quarter hour
MINUTES = (15, 240, 60)  # a block's length: least, most, when the task names none
MAX_BLOCKS = 20

Span = tuple[datetime, datetime]


class CalendarInvalid(ToolFailed):
    status_code = 422
    code = "calendar_invalid"
    default_detail = (
        "Give the tasks (one per line), a known time zone and your own blocks."
    )


class CalendarBusy(ToolFailed):
    status_code = 409
    code = "calendar_busy"
    default_detail = "That time is no longer free in your calendar. Plan again."


class BlockExpired(ToolFailed):
    status_code = 409
    code = "expired"
    default_detail = "A block's time has passed. Plan again."


@dataclass(frozen=True)
class Plan:
    blocks: list[CalendarBlock]
    unplaced: list[str]  # titles with no free time left this week
    calendar_id: str


def zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name.strip() or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        raise CalendarInvalid() from None


def tasks(text: str) -> list[tuple[str, int]]:
    """One task per line, ``title`` or ``title | minutes``."""
    out = []
    for line in text.splitlines():
        title, _, length = line.partition("|")
        title = one_line(title)[:200]
        if not title:
            continue
        low, high, default = MINUTES
        minutes = int(length) if length.strip().isdigit() else default
        out.append((title, min(max(minutes, low), high)))
    if not 1 <= len(out) <= MAX_BLOCKS:
        raise CalendarInvalid()
    return out


def windows(now: datetime, tz: ZoneInfo) -> list[Span]:
    """The working hours of the next ``DAYS`` days, in UTC, from the next quarter hour."""
    start = now + (datetime.min.replace(tzinfo=UTC) - now) % STEP
    today = start.astimezone(tz).date()
    out = []
    for n in range(DAYS):
        day = today + timedelta(days=n)
        if day.weekday() >= 5:
            continue
        begin, end = (datetime.combine(day, t, tz).astimezone(UTC) for t in DAY_HOURS)
        if end > start:
            out.append((max(begin, start), end))
    return out


def first_free(
    free: list[Span], busy: list[Span], length: timedelta
) -> datetime | None:
    for start, end in free:
        at = start
        for b_start, b_end in sorted(busy):
            if b_end <= at or b_start >= end:
                continue
            if b_start - at >= length:
                break
            at = max(at, b_end)
        if end - at >= length:
            return at
    return None


def _overlap(a: Span, b: Span) -> bool:
    return a[0] < b[1] and b[0] < a[1]


def _instant(value: Any) -> datetime:
    try:
        return datetime.fromisoformat(str(value)).astimezone(UTC)
    except ValueError:
        raise google.GoogleUnavailable() from None


async def _busy(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, calendar: str, span: Span
) -> list[Span]:
    """The person's busy times in ``span`` (Google's free/busy: times only, never titles)."""
    body = {
        "timeMin": span[0].isoformat(),
        "timeMax": span[1].isoformat(),
        "items": [{"id": calendar}],
    }
    data = await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path="/freeBusy", body=body
    )
    found = ((data or {}).get("calendars") or {}).get(calendar)
    if not isinstance(found, dict) or found.get("errors"):
        raise google.GoogleUnavailable()
    return [
        (_instant(b.get("start")), _instant(b.get("end")))
        for b in found.get("busy") or []
    ]


async def _calendar(db: AsyncSession, org_id: UUID, user_id: UUID) -> str:
    found = await google.calendar_id(db, org_id=org_id, user_id=user_id)
    if found is None:
        raise google.NotConnected()
    return found


async def plan_week(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    todo: str,
    tz_name: str,
    now: datetime,
) -> Plan:
    """Each task into the first free working time of the week, in order; stored ``proposed``."""
    tz, wanted = zone(tz_name), tasks(todo)
    calendar = await _calendar(db, org_id, user_id)
    free = windows(now, tz)
    busy = (
        await _busy(
            db, org_id=org_id, user_id=user_id, calendar=calendar,
            span=(free[0][0], free[-1][1]),
        )
        if free
        else []
    )  # fmt: skip
    blocks, unplaced = [], []
    for title, minutes in wanted:
        length = timedelta(minutes=minutes)
        at = first_free(free, busy, length)
        if at is None:
            unplaced.append(title)
            continue
        busy.append((at, at + length))
        blocks.append(
            CalendarBlock(
                org_id=org_id, user_id=user_id, title=title, starts_at=at,
                ends_at=at + length, status="proposed",
            )
        )  # fmt: skip
    await repo.add(db, blocks)
    return Plan(blocks, unplaced, calendar)


async def write_blocks(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    ids: Sequence[UUID],
    calendar_id: str,
    now: datetime,
) -> int:
    """Write the person's ``proposed`` blocks among ``ids`` to their calendar; the number written
    now (0: all were written already). Refuses all of them if one is gone, past or overlaps."""
    calendar = await _calendar(db, org_id, user_id)
    if calendar_id.strip() != calendar:
        raise CalendarInvalid()  # only the calendar the person connected
    blocks = await repo.of_user(db, org_id=org_id, user_id=user_id, ids=ids)
    if len(blocks) != len(set(ids)):
        raise CalendarInvalid()  # unknown, or another person's
    todo = [
        (b.id, b.title, b.starts_at, b.ends_at)
        for b in blocks
        if b.status == "proposed"
    ]
    if not todo:
        return 0
    if todo[0][2] <= now:
        raise BlockExpired()
    spans = [(start, end) for _, _, start, end in todo]
    busy = await _busy(
        db, org_id=org_id, user_id=user_id, calendar=calendar,
        span=(spans[0][0], max(end for _, end in spans)),
    )  # fmt: skip
    if any(_overlap(s, b) for i, s in enumerate(spans) for b in busy + spans[i + 1 :]):
        raise CalendarBusy()
    for block_id, title, start, end in todo:
        event = {
            "id": block_id.hex,  # Google's event id: a second insert is refused (409)
            "summary": title,
            "start": {"dateTime": start.isoformat()},
            "end": {"dateTime": end.isoformat()},
        }
        await google.calendar_call(
            db, org_id=org_id, user_id=user_id, path="/calendars/{calendar}/events",
            body=event,
        )  # fmt: skip
        await repo.mark_written(db, org_id=org_id, block_id=block_id)
        await db.commit()
    return len(todo)


# Google's eleven event colors, by the names its own calendar shows
COLORS = {
    "lavender": "1", "sage": "2", "grape": "3", "flamingo": "4", "banana": "5", "tangerine": "6",
    "peacock": "7", "graphite": "8", "blueberry": "9", "basil": "10", "tomato": "11",
}  # fmt: skip
_COLOR_NAMES = {number: name for name, number in COLORS.items()}
MAX_COLORED = 50  # events (a repeating one counts once) on one card


class NothingToColor(ToolFailed):
    status_code = 409
    code = "nothing_to_change"
    default_detail = "These events already have these colors."


def _color(name: str) -> str:
    name = name.strip().lower()
    if name not in COLORS:
        raise CalendarInvalid()
    return name


def color_plan(text: str) -> dict[str, str]:
    """Event id -> color, from lines ``color | id, id``."""
    plan: dict[str, str] = {}
    for line in filter(str.strip, text.splitlines()):
        name, _, ids = line.partition("|")
        for event_id in ids.replace(",", " ").split():
            if not _EVENT_ID.fullmatch(event_id):
                raise CalendarInvalid()
            plan[event_id] = _color(name)
    if not plan:
        raise CalendarInvalid()
    return plan


async def _color_args(
    db: AsyncSession, org_id: UUID, user_id: UUID, calendar: str, colors: str
) -> dict[str, str]:
    """What a card asks the person to confirm (ADR 0088): each event as Google names it now, by its
    new color (``events``); a repeating one once, for all its days. Those that have the color
    already are left out. Reads only."""
    plan = color_plan(colors)
    found = await read_events(
        db, org_id=org_id, user_id=user_id, start=datetime.now(UTC) - COLOR_PAST, end=None,
        limit=RANGE_EVENTS,
    )  # fmt: skip
    if not found:
        raise google.GoogleUnavailable()
    known = {e["id"]: e for e in found}
    if not plan.keys() <= known.keys():
        raise google.EventGone()  # an id the model made up, or one deleted since
    chosen: dict[str, tuple[str, dict[str, Any]]] = {}
    for event_id, name in plan.items():
        event = known[event_id]
        if event["color"] != name:
            chosen.setdefault(event["series"], (name, event))
    if not chosen:
        raise NothingToColor()
    if len(chosen) > MAX_COLORED:
        raise CalendarInvalid()
    ids: dict[str, list[str]] = {}
    lines = []
    for series, (name, event) in sorted(
        chosen.items(), key=lambda c: (int(COLORS[c[1][0]]), c[1][1]["starts_at"])
    ):
        ids.setdefault(name, []).append(series)
        tz = zone(event["tz"])
        when = span_text(
            event["starts_at"].astimezone(tz), event["ends_at"].astimezone(tz)
        )
        repeats = " ↻" if series != event["id"] else ""
        lines.append(f"{name} | {when}{repeats} | {event['title'][:80]}")
    return {
        "calendar_id": calendar,
        "colors": "\n".join(f"{name} | {' '.join(i)}" for name, i in ids.items()),
        "events": "\n".join(lines),
    }


async def set_colors(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, calendar_id: str, colors: str
) -> tuple[int, int]:
    """Color events of the person's own calendar; nothing else of them changes. (done, asked)"""
    if calendar_id.strip() != await _calendar(db, org_id, user_id):
        raise CalendarInvalid()  # only the calendar the person connected
    plan = color_plan(colors)
    if len(plan) > MAX_COLORED:
        raise CalendarInvalid()
    done = await google.calendar_patch_many(
        db, org_id=org_id, user_id=user_id,
        changes={i: {"colorId": COLORS[name]} for i, name in plan.items()},
    )  # fmt: skip
    _forget(user_id)
    if not done:
        raise google.GoogleUnavailable()
    return done, len(plan)


_EVENT_ID = re.compile(r"[A-Za-z0-9_]{5,1024}")  # Google's own alphabet, never a path


def _forget(user_id: UUID) -> None:
    """The person's change shows at once, not a minute later."""
    for key in [k for k in _events if k[0] == user_id]:
        del _events[key]


def _event_path(event_id: str) -> str:
    if not _EVENT_ID.fullmatch(event_id.strip()):
        raise CalendarInvalid()
    return f"/calendars/{{calendar}}/events/{event_id.strip()}"


def _when(text: str, tz: tzinfo | None) -> datetime:
    try:
        at = datetime.fromisoformat(text.strip())
    except ValueError:
        raise CalendarInvalid() from None
    return at if at.tzinfo else at.replace(tzinfo=tz)


async def calendar_zone(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> str:
    """The name of the connected calendar's own zone (Google sends it with any list of events)."""
    data = await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path="/calendars/{calendar}/events",
        params={"maxResults": "1"},
    )  # fmt: skip
    return str((data or {}).get("timeZone") or "UTC")


async def _span(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, start: str, end: str, tz_name: str
) -> Span:
    """Both ends of an event; one without an offset is in the zone given, else the calendar's."""
    first, last = _when(start, None), _when(end, None)
    if first.tzinfo is None or last.tzinfo is None:
        tz = zone(
            tz_name.strip() or await calendar_zone(db, org_id=org_id, user_id=user_id)
        )
        first, last = _when(start, tz), _when(end, tz)
    if last <= first:
        raise CalendarInvalid()
    return first, last


def span_text(first: datetime, last: datetime) -> str:
    """``2026-12-23 17:00–18:00``: the same in every language."""
    end = f"{last:%H:%M}" if last.date() == first.date() else f"{last:%Y-%m-%d %H:%M}"
    return f"{first:%Y-%m-%d %H:%M}–{end}"


async def _event_now(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, event_id: str
) -> tuple[str, datetime, datetime]:
    """One timed event as Google has it now: its title, start and end in the calendar's zone."""
    data = await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path=_event_path(event_id), method="GET"
    )
    if (
        not data or data.get("status") == "cancelled"
    ):  # Google still answers a deleted one
        raise google.EventGone()
    a, b = (data.get("start") or {}), (data.get("end") or {})
    if "dateTime" not in a or "dateTime" not in b:
        raise CalendarInvalid()  # an all-day event: the calendar tool never lists one
    first, last = (
        datetime.fromisoformat(a["dateTime"]),
        datetime.fromisoformat(b["dateTime"]),
    )
    # Google writes the calendar's offset; the zone's name, when it agrees, also knows summer time
    named = first.astimezone(zone(str(a.get("timeZone") or "")))
    if named.utcoffset() == first.utcoffset():
        first = named
    title = one_line(str(data.get("summary") or ""))[:200] or "(no title)"
    return title, first, last.astimezone(first.tzinfo)


async def change_args(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, args: dict[str, str]
) -> dict[str, str]:
    """What a card asks the person to confirm (ADR 0076): the event named as it is now (``event``,
    ``when``), in the calendar they connected, and new times with their offset (a time without
    one is in the event's own zone). Reads only."""
    await bind_org(db, org_id)  # the sealed Google token is under row-level security
    calendar = await _calendar(db, org_id, user_id)
    if "colors" in args:
        return await _color_args(db, org_id, user_id, calendar, args["colors"])
    if "event_id" not in args:
        raise CalendarInvalid()
    title, first, last = await _event_now(
        db, org_id=org_id, user_id=user_id, event_id=args["event_id"]
    )
    out = {
        "event_id": args["event_id"],
        "calendar_id": calendar,
        "event": title,
        "when": span_text(first, last),
    }
    if new := one_line(args.get("title", ""))[:200]:
        out["title"] = new
    if ("new_start" in args) != ("new_end" in args):
        raise CalendarInvalid()  # a move gives both ends
    if "new_start" in args:
        given = args.get("timezone")
        tz = zone(given) if given else first.tzinfo
        start, end = _when(args["new_start"], tz), _when(args["new_end"], tz)
        if end <= start:
            raise CalendarInvalid()
        out["new_start"], out["new_end"] = start.isoformat(), end.isoformat()
    return out


async def new_event_args(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, args: dict[str, str]
) -> dict[str, str]:
    """What a card asks the person to confirm before one event is added: its title and its times
    with their offset, in the calendar they connected. Writes nothing."""
    await bind_org(db, org_id)  # the sealed Google token is under row-level security
    calendar = await _calendar(db, org_id, user_id)
    title = one_line(args["title"])[:200]
    if not title:
        raise CalendarInvalid()
    first, last = await _span(
        db, org_id=org_id, user_id=user_id, start=args["new_start"], end=args["new_end"],
        tz_name=args.get("timezone", ""),
    )  # fmt: skip
    return {
        "calendar_id": calendar,
        "title": title,
        "new_start": first.isoformat(),
        "new_end": last.isoformat(),
    } | ({"color": _color(args["color"])} if args.get("color") else {})


async def create_event(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    calendar_id: str,
    title: str,
    start: str,
    end: str,
    tz_name: str,
    color: str = "",
) -> str:
    """Add one event at the time asked for, also over another one (the person chose the time).
    No guests, so nobody else hears of it."""
    if calendar_id.strip() != await _calendar(db, org_id, user_id):
        raise CalendarInvalid()  # only the calendar the person connected
    summary = one_line(title)[:200]
    if not summary:
        raise CalendarInvalid()
    first, last = await _span(
        db, org_id=org_id, user_id=user_id, start=start, end=end, tz_name=tz_name
    )
    await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path="/calendars/{calendar}/events",
        body={
            "summary": summary,
            "start": {"dateTime": first.isoformat()},
            "end": {"dateTime": last.isoformat()},
        }
        | ({"colorId": COLORS[_color(color)]} if color else {}),
    )  # fmt: skip
    _forget(user_id)
    return "created"


async def change_event(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    event_id: str,
    calendar_id: str,
    title: str,
    start: str,
    end: str,
    tz_name: str,
) -> str:
    """Rename and/or move one event of the person's own calendar (only what is given changes).
    A moved event must still end after it starts. Returns what changed, for the step's result."""
    if calendar_id.strip() != await _calendar(db, org_id, user_id):
        raise CalendarInvalid()  # only the calendar the person connected
    body: dict[str, Any] = {}
    if title.strip():
        body["summary"] = one_line(title)[:200]
    if bool(start.strip()) != bool(end.strip()):
        raise CalendarInvalid()  # a move gives both ends
    if start.strip():
        first, last = await _span(
            db, org_id=org_id, user_id=user_id, start=start, end=end, tz_name=tz_name
        )
        body["start"], body["end"] = (
            {"dateTime": first.isoformat()},
            {"dateTime": last.isoformat()},
        )
    if not body:
        raise CalendarInvalid()
    await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path=_event_path(event_id), body=body,
        method="PATCH",
    )  # fmt: skip
    _forget(user_id)
    return "updated"


async def delete_event(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, event_id: str, calendar_id: str
) -> str:
    if calendar_id.strip() != await _calendar(db, org_id, user_id):
        raise CalendarInvalid()
    await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path=_event_path(event_id), method="DELETE"
    )
    _forget(user_id)
    return "deleted"


async def upcoming(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, now: datetime, limit: int
) -> list[CalendarBlock]:
    """The person's blocks not over yet, soonest first. One query: the caller binds the org."""
    return await repo.upcoming(db, org_id=org_id, user_id=user_id, now=now, limit=limit)


EVENTS_TTL = (
    60.0  # Today polls every 30 s: Google is asked once a minute per person and range
)
_events: dict[
    tuple[UUID, str], tuple[float, list[dict[str, Any]]]
] = {}  # ponytail: per instance
RANGE_MAX = timedelta(days=45)  # a month view with its edges
COLOR_PAST = timedelta(days=7)  # this week from its Monday can be colored too
RANGE_EVENTS = 250  # Google's page size; a month of one person's calendar fits


async def read_events(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    start: datetime,
    end: datetime | None,
    limit: int,
) -> list[dict[str, Any]]:
    """The person's timed events in their own Google calendar from ``start`` (to ``end``, or
    onward) as id, title, start, end: read live, never stored or logged. Raises ``NotConnected``
    or ``GoogleUnavailable``: an empty list means a free calendar, nothing else. All-day events are left out (no time to show). ponytail: Google
    Tasks are a different API and are not read."""
    key = (user_id, f"{start.isoformat()}|{end.isoformat() if end else ''}")
    hit = _events.get(key)
    if hit and clock.monotonic() - hit[0] < EVENTS_TTL:
        return hit[1][:limit]
    params = {
        "timeMin": start.isoformat(),
        "singleEvents": "true",
        "orderBy": "startTime",
        "maxResults": str(min(limit, RANGE_EVENTS)),
    }
    if end is not None:
        params["timeMax"] = end.isoformat()
    data = await google.calendar_call(
        db, org_id=org_id, user_id=user_id, path="/calendars/{calendar}/events",
        params=params,
    )  # fmt: skip
    found: list[dict[str, Any]] = []
    for e in (data or {}).get("items") or []:
        a, b = (e.get("start") or {}), (e.get("end") or {})
        if e.get("status") == "cancelled" or "dateTime" not in a or "dateTime" not in b:
            continue
        found.append(
            {
                "id": str(e.get("id", "")),
                "title": one_line(str(e.get("summary") or ""))[:200] or "(no title)",
                "starts_at": _instant(a["dateTime"]),
                "ends_at": _instant(b["dateTime"]),
                "color": _COLOR_NAMES.get(
                    str(e.get("colorId"))
                ),  # None: the calendar's own
                "series": str(e.get("recurringEventId") or e.get("id", "")),
                "tz": str((data or {}).get("timeZone") or "UTC"),  # the calendar's own
            }
        )
    _events[key] = (clock.monotonic(), found)
    return found[:limit]


async def events_between(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    start: datetime,
    end: datetime | None,
    limit: int,
) -> list[dict[str, Any]]:
    """``read_events`` for a page that shows other things too: empty when Google cannot be read. Never
    for an answer that would say "nothing planned"."""
    try:
        return await read_events(
            db, org_id=org_id, user_id=user_id, start=start, end=end, limit=limit
        )
    except (google.NotConnected, google.GoogleUnavailable):
        return []


async def upcoming_events(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, now: datetime, limit: int
) -> list[dict[str, Any]]:
    """The next events from now (ADR 0064), for Today."""
    return await events_between(
        db, org_id=org_id, user_id=user_id, start=now, end=None, limit=limit
    )


# ``off``: never connected; ``expired``: Google ended the link; ``down``: Google does not answer now
GoogleState = Literal["on", "off", "expired", "down"]


async def calendar_range(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, start: datetime, end: datetime
) -> tuple[GoogleState, list[dict[str, Any]]]:
    """Everything of the person's between ``start`` and ``end`` for the calendar screen: whether
    Google could be read, and their Google events plus the blocks planned here, in time order.
    A block already written to Google is shown once (Google's event id is the block's id)."""
    if not timedelta(0) < end - start <= RANGE_MAX:
        raise CalendarInvalid()
    blocks = await repo.between(
        db, org_id=org_id, user_id=user_id, start=start, end=end
    )
    state: GoogleState = "on"
    events: list[dict[str, Any]] = []
    try:
        events = await read_events(
            db, org_id=org_id, user_id=user_id, start=start, end=end, limit=RANGE_EVENTS
        )
    except google.GoogleUnavailable:
        state = "down"
    except google.NotConnected:
        link = await google.link_status(db, org_id=org_id, user_id=user_id)
        state = "expired" if link == "expired" else "off"
    written = {b.id.hex for b in blocks}
    colors = {e["id"]: e["color"] for e in events}
    items = [
        {"id": b.id.hex, "title": b.title, "starts_at": b.starts_at, "ends_at": b.ends_at, "source": "block", "status": b.status, "color": colors.get(b.id.hex)}
        for b in blocks
    ] + [
        {**e, "source": "google", "status": "busy"}
        for e in events
        if e["id"] not in written
    ]  # fmt: skip
    return state, sorted(items, key=lambda i: i["starts_at"])


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, Any]]]:
    return {"calendar_blocks": rows_as_dicts(await repo.all_for_org(db, org_id=org_id))}
