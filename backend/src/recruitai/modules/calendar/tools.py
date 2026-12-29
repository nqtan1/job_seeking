"""The calendar pack (Daybook B13), registered in ``core.tools``. Planning stays inside the app
(level 2); writing to Google leaves it (level 3: the person approves, ``target`` = the calendar).
Both need an active Google connection, which the authority gate checks (``google.NEEDS``)."""

from datetime import UTC, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from recruitai.core.tools import Call, Cap, Tool, register, register_reader
from recruitai.modules.agents.connections import google
from recruitai.modules.calendar import service
from recruitai.modules.calendar.service import CalendarInvalid


def _user(c: Call) -> UUID:
    if c.user_id is None:
        raise google.NotConnected()  # a calendar is a person's
    return c.user_id


async def _plan_week(c: Call) -> dict[str, str]:
    tz = service.zone(c.get("timezone"))
    plan = await service.plan_week(
        c.db, org_id=c.org_id, user_id=_user(c), todo=c.get("tasks"),
        tz_name=c.get("timezone"), now=datetime.now(UTC),
    )  # fmt: skip
    lines = [
        f"- {b.starts_at.astimezone(tz):%a %d %b %H:%M}–{b.ends_at.astimezone(tz):%H:%M} {b.title}"
        for b in plan.blocks
    ] + [f"- not placed this week: {title}" for title in plan.unplaced]
    await c.db.commit()
    return {
        "text": "\n".join(lines),
        "block_ids": ",".join(str(b.id) for b in plan.blocks),
        "calendar_id": plan.calendar_id,
    }


async def _events(c: Call) -> dict[str, str]:
    """The person's next Google events as text for an agent to reason about (ADR 0064)."""
    if c.get("days"):
        return await _overview(c)
    now = datetime.now(UTC)
    found = await service.read_events(  # unreadable is an error here, never "nothing planned"
        c.db, org_id=c.org_id, user_id=_user(c), start=now, end=None, limit=service.MAX_BLOCKS
    )  # fmt: skip
    # their calendar's own zone, unless the caller names one
    tz = service.zone(
        c.get("timezone")
        or (
            found[0]["tz"]
            if found
            else await service.calendar_zone(c.db, org_id=c.org_id, user_id=_user(c))
        )
    )
    return await _listed(c, found, tz, now)


async def _overview(c: Call) -> dict[str, str]:
    """Whole weeks from this Monday, a repeating event once: what coloring a calendar needs."""
    try:
        days = min(max(int(c.get("days")), 1), service.RANGE_MAX.days)
    except ValueError:
        raise CalendarInvalid() from None
    who = {"org_id": c.org_id, "user_id": _user(c)}
    tz = service.zone(c.get("timezone") or await service.calendar_zone(c.db, **who))
    now = datetime.now(UTC)
    today = now.astimezone(tz).date()
    monday = datetime.combine(today - timedelta(days=today.weekday()), time(), tz)
    found = await service.read_events(
        c.db, **who, start=monday, end=monday + timedelta(days=days), limit=service.RANGE_EVENTS
    )  # fmt: skip
    once = {e["series"]: e for e in reversed(found)}  # the first day of each
    return await _listed(c, sorted(once.values(), key=lambda e: e["starts_at"]), tz, now)  # fmt: skip


async def _listed(
    c: Call, found: list[dict[str, Any]], tz: ZoneInfo, now: datetime
) -> dict[str, str]:
    lines = [f"Now: {now.astimezone(tz):%a %d %b %Y %H:%M} ({tz.key})"] + [
        f"- {e['starts_at'].astimezone(tz):%a %d %b %H:%M}–{e['ends_at'].astimezone(tz):%H:%M} {e['title']}"
        f"{' (repeats)' if e['series'] != e['id'] else ''} [id {e['id']}] [color {e['color'] or 'none'}]"
        for e in found
    ]
    calendar = await google.calendar_id(c.db, org_id=c.org_id, user_id=_user(c)) or ""
    lines.append(f"(calendar_id: {calendar})")  # what create/update/delete ask for
    return {"text": "\n".join(lines), "calendar_id": calendar}


async def _create_event(c: Call) -> dict[str, str]:
    status = await service.create_event(
        c.db, org_id=c.org_id, user_id=_user(c), calendar_id=c.get("calendar_id"),
        title=c.get("title"), start=c.get("new_start"), end=c.get("new_end"),
        tz_name=c.get("timezone"), color=c.get("color"),
    )  # fmt: skip
    return {"status": status}


async def _update_event(c: Call) -> dict[str, str]:
    if c.get("colors"):
        done, asked = await service.set_colors(
            c.db, org_id=c.org_id, user_id=_user(c), calendar_id=c.get("calendar_id"),
            colors=c.get("colors"),
        )  # fmt: skip
        return {"status": "updated", "colored": f"{done}/{asked}"}
    status = await service.change_event(
        c.db, org_id=c.org_id, user_id=_user(c), event_id=c.get("event_id"),
        calendar_id=c.get("calendar_id"), title=c.get("title"), start=c.get("new_start"),
        end=c.get("new_end"), tz_name=c.get("timezone"),
    )  # fmt: skip
    return {"status": status}


async def _delete_event(c: Call) -> dict[str, str]:
    status = await service.delete_event(
        c.db, org_id=c.org_id, user_id=_user(c), event_id=c.get("event_id"),
        calendar_id=c.get("calendar_id"),
    )  # fmt: skip
    return {"status": status}


async def _add_blocks(c: Call) -> dict[str, str]:
    try:
        ids = [UUID(i) for i in c.get("block_ids").replace(",", " ").split()]
    except ValueError:
        raise CalendarInvalid() from None
    if not 1 <= len(ids) <= service.MAX_BLOCKS:
        raise CalendarInvalid()
    written = await service.write_blocks(
        c.db, org_id=c.org_id, user_id=_user(c), ids=ids,
        calendar_id=c.get("calendar_id"), now=datetime.now(UTC),
    )  # fmt: skip
    return {"status": f"written {written}" if written else "already done"}


register(
    Tool(
        "calendar_plan_week",
        "calendar",
        (("tasks", True), ("timezone", False)),
        ("text", "block_ids", "calendar_id"),
        effect="write",
        needs=google.NEEDS,
        description=(
            "Plan tasks (one per line, 'title | minutes') into free working time of the "
            "user's Google Calendar this week; proposes blocks, writes nothing to Google."
        ),
        hints={"tasks": "One per line, e.g. 'Write the report | 90'."},
    ),
    _plan_week,
)
register(
    Tool(
        "calendar_add_blocks",
        "calendar",
        (("block_ids", True), ("calendar_id", True)),
        ("status",),
        effect="outside",
        # counted per call in the effects ledger; a repeat is safe by itself (written blocks are
        # skipped, Google refuses a second event with the same id), so a resumed step may run again
        cap=Cap(20, once=False),
        target="calendar_id",
        needs=google.NEEDS,
        description="Write proposed calendar blocks (ids from calendar_plan_week) to the user's Google Calendar.",
    ),
    _add_blocks,
)

_COLOR_LIST = (
    "lavender, sage (light green), grape (purple), flamingo (pink), banana (yellow), tangerine "
    "(orange), peacock (light blue), graphite (grey), blueberry (dark blue), basil (green), "
    "tomato (red)"
)
_EVENT_HINTS = {
    "title": "The event's name as the person would write it.",
    "new_start": "An ISO date-time, e.g. 2027-01-15T14:00:00.",
    "new_end": "An ISO date-time, e.g. 2027-01-15T14:00:00.",
    "calendar_id": "From calendar_events.",
    "timezone": "An IANA name such as Europe/Paris, when the person gives a place.",
}
register(
    Tool(
        "calendar_create_event",
        "calendar",
        (
            ("title", True),
            ("new_start", True),  # not "start": see calendar_update_event
            ("new_end", True),
            ("calendar_id", True),
            ("timezone", False),
            ("color", False),
        ),
        ("status",),
        effect="outside",
        own_account=True,
        cap=Cap(20),  # once: a resumed step would add the event a second time
        target="calendar_id",
        needs=google.NEEDS,
        description=(
            "Add ONE event to the user's Google Calendar at an exact time they asked for. Read "
            "calendar_events first: it says what day it is now and the calendar_id. new_start and "
            "new_end are ISO date-times."
        ),
        hints=_EVENT_HINTS
        | {"color": f"One of: {_COLOR_LIST}. The one its kind of event already has."},
    ),
    _create_event,
)
register(
    Tool(
        "calendar_update_event",
        "calendar",
        (
            ("calendar_id", True),
            ("event_id", False),  # the one to rename or move; not with ``colors``
            ("title", False),
            # not "start": that name only links flow steps, so the chat never offers it
            ("new_start", False),
            ("new_end", False),
            ("timezone", False),
            ("colors", False),
        ),
        ("status", "colored"),
        effect="outside",
        own_account=True,
        cap=Cap(20, once=False),  # a repeat sets the same values again: safe to resume
        target="calendar_id",
        needs=google.NEEDS,
        description=(
            "Change existing events of the user's Google Calendar, in one of two ways. Rename and/or "
            "move ONE: event_id with title, or with new_start and new_end together. Color MANY at "
            "once, on one card: only colors, after reading calendar_events with days; a repeating "
            "event is colored on all its days, and nothing but the color changes."
        ),
        hints=_EVENT_HINTS
        | {
            "event_id": "From calendar_events, without the brackets.",
            "colors": "One line per color, 'color | event ids', e.g. 'peacock | abc123, def456'; "
            f"at most {service.MAX_COLORED} events. Colors: {_COLOR_LIST}.",
        },
    ),
    _update_event,
)
register(
    Tool(
        "calendar_delete_event",
        "calendar",
        (("event_id", True), ("calendar_id", True)),
        ("status",),
        effect="outside",
        own_account=True,
        cap=Cap(
            10, once=False
        ),  # deleting twice is the same as once (a gone event is refused)
        target="calendar_id",
        needs=google.NEEDS,
        description=(
            "Delete ONE event of the user's Google Calendar (event_id from calendar_events). "
            "Only when the user asked for it."
        ),
    ),
    _delete_event,
)


async def _next_blocks(c: Call) -> dict[str, Any] | None:
    """The Today brief's ``calendar_next`` source: the person's next blocks, soonest first, in one
    query (the caller has bound the org), and their next Google events (ADR 0064). None without a
    person."""
    if c.user_id is None:
        return None
    try:
        limit = max(1, min(int(c.get("limit", "5")), service.MAX_BLOCKS))
    except ValueError:
        limit = 5
    now = datetime.now(UTC)
    blocks = await service.upcoming(
        c.db, org_id=c.org_id, user_id=c.user_id, now=now, limit=limit
    )
    events = await service.upcoming_events(
        c.db, org_id=c.org_id, user_id=c.user_id, now=now, limit=limit
    )
    return {
        "events": events,
        "blocks": [
            {
                "id": b.id,
                "title": b.title,
                "starts_at": b.starts_at,
                "ends_at": b.ends_at,
            }
            for b in blocks
        ],
    }


register_reader("calendar_next", _next_blocks)
register(
    Tool(
        "calendar_events",
        "calendar",
        (("timezone", False), ("days", False)),
        ("text", "calendar_id"),
        chat=True,
        untrusted=True,  # event titles are written by whoever invited the person
        needs=google.NEEDS,
        description=(
            "List the next timed events of the user's Google Calendar (title, day, hours, color), to "
            "check their agenda or find free time. Reads only; changes nothing."
        ),
        hints={
            "days": "Only for colors or an overview: whole weeks from this Monday, a repeating event "
            "listed once. 7 = this week, 14 = with next week, at most 45."
        },
    ),
    _events,
)
