"""The diary (ADR 0077): code collects and counts dated facts, one model call tells the story. No
FastAPI imports. Titles, texts and facts are never logged or put in an error."""

from datetime import UTC, date, datetime, timedelta
from typing import Any, cast
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway, TextPart, without_nul
from recruitai.ai.prompts.diary import PROMPT_VERSION, SYSTEM_PROMPT
from recruitai.ai.prompts.language import with_language
from recruitai.config import get_settings as app_settings
from recruitai.core import inbox
from recruitai.core.errors import AppError, NotFound, ValidationFailed
from recruitai.core.export import rows_as_dicts
from recruitai.core.tasks import enqueue
from recruitai.modules.diary import facts as sources
from recruitai.modules.diary import repository as repo
from recruitai.modules.diary import schemas as s
from recruitai.modules.diary import story
from recruitai.modules.diary.models import SCHEMA_VERSION, DiaryPage
from recruitai.modules.identity import service as identity

WRITE_TASK = "diary:write"  # registered by the worker (namespace "diary")
STALE_AFTER = timedelta(minutes=10)
TICK_HOUR = 20  # local time
EXCERPT = 160


def _now() -> datetime:
    return datetime.now(UTC)


def _status(page: DiaryPage, now: datetime) -> tuple[s.Status, str | None]:
    """``writing`` for too long reads as failed: its worker is gone."""
    since = page.writing_since
    if page.status == "writing" and since and now - since > STALE_AFTER:
        return "failed", "diary_timeout"
    return cast(s.Status, page.status), page.error_code


def _facts(page: DiaryPage) -> s.Facts:
    if page.data is None:
        return s.Facts(facts=[], counts={})
    return s.Facts.model_validate(page.data["facts"])


def _story(page: DiaryPage) -> s.Story | None:
    found = (page.data or {}).get("story")
    return s.Story.model_validate(found) if found else None


def _summary(page: DiaryPage) -> str:
    if page.edited_summary is not None:
        return page.edited_summary
    told = _story(page)
    return " ".join(line.text for line in told.summary) if told else ""


def _item(page: DiaryPage) -> s.DiaryPageItem:
    return s.DiaryPageItem(
        id=page.id,
        period=cast(s.Period, page.period),
        starts_on=page.starts_on,
        ends_on=page.ends_on,
        status=_status(page, _now())[0],
        excerpt=_summary(page)[:EXCERPT] or None,
    )


def _out(page: DiaryPage) -> s.DiaryPageOut:
    found, told = _facts(page), _story(page)
    status, code = _status(page, _now())
    return s.DiaryPageOut(
        **_item(page).model_dump(exclude={"status"}),
        status=status,
        facts=found.facts,
        counts=found.counts,
        facts_left_out=found.facts_left_out,
        story=told,
        edited_summary=page.edited_summary,
        own_words=page.own_words,
        error_code=code,
        written_at=page.written_at,
    )


async def get_settings(
    db: AsyncSession, *, org_id: UUID, user_id: UUID
) -> s.DiarySettings:
    row = await repo.prefs(db, org_id=org_id, user_id=user_id)
    return s.DiarySettings.model_validate(row) if row else s.DiarySettings()


async def save_settings(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, wanted: s.DiarySettings
) -> s.DiarySettings:
    await repo.save_prefs(
        db, org_id=org_id, user_id=user_id, values=wanted.model_dump()
    )
    await db.commit()
    return wanted


async def _gather(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    period: s.Period,
    first: date,
    last: date,
    tz: ZoneInfo,
) -> tuple[s.Facts, list[str]]:
    """The period's facts: read live, plus what its stored page kept, since the source may be gone
    (a live fact wins). A month also reads its day and week pages, with their summaries."""
    app, now = app_settings(), _now()
    prefs = await get_settings(db, org_id=org_id, user_id=user_id)
    start, end = sources.bounds(first, last, tz)
    scope = sources.Scope(db, app, org_id, user_id, start, end, now)
    kept: list[s.DiaryFact] = []
    earlier: list[str] = []
    off = {
        "event": not (prefs.include_calendar and app.helpers_enabled),
        "chat": not prefs.include_chats,
        "work": not app.helpers_enabled,
        "flow_run": not app.helpers_enabled,
        "note": not app.notes_enabled,
        "cv_review": not app.cv_review_enabled,
    }
    for page in await repo.overlapping(
        db, org_id=org_id, user_id=user_id, period=period, first=first, last=last
    ):
        stored = _facts(page).facts
        kept += [
            f
            for f in stored
            if f.state == "done" and start <= f.at < end and not off.get(f.kind)
        ]
        # its summary may name what the person has switched off since: left out whole
        told = None if any(off.get(f.kind) for f in stored) else _story(page)
        inside = page.starts_on >= first and page.ends_on <= last
        if told and page.period != period and inside:
            earlier.append(" ".join(line.text for line in told.summary))
    live = await sources.collect(scope, prefs)
    return sources.package([*kept, *live]), earlier


async def preview(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, period: s.Period, timezone: str
) -> s.DiaryPreview:
    tz = ZoneInfo(timezone)
    first, last = sources.period_of(period, _now().astimezone(tz).date())
    found, _ = await _gather(
        db, org_id=org_id, user_id=user_id, period=period, first=first, last=last, tz=tz
    )
    page = await repo.find(
        db, org_id=org_id, user_id=user_id, period=period, starts_on=first
    )
    return s.DiaryPreview(
        **found.model_dump(),
        period=period,
        starts_on=first,
        ends_on=last,
        page_id=page.id if page else None,
    )


async def list_pages(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, before: date | None, limit: int
) -> s.DiaryPageList:
    # one day can start three pages (day, week, month): they stay together, so the cursor is a date
    rows = await repo.listed(
        db, org_id=org_id, user_id=user_id, before=before, limit=limit + 3
    )
    cut = rows[limit - 1].starts_on if len(rows) > limit else None
    page = [r for r in rows if cut is None or r.starts_on >= cut]
    return s.DiaryPageList(
        items=[_item(r) for r in page],
        next_before=cut if len(rows) > len(page) else None,
    )


async def _page(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> DiaryPage:
    page = await repo.get(db, org_id=org_id, user_id=user_id, page_id=page_id)
    if page is None:
        raise NotFound("This page is no longer in your diary.")
    return page


async def get_page(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> s.DiaryPageOut:
    return _out(await _page(db, org_id=org_id, user_id=user_id, page_id=page_id))


async def _start(db: AsyncSession, page: DiaryPage, *, automatic: bool) -> None:
    """Queue the writing job and mark the page as waiting for it, in the caller's transaction."""
    page.status, page.error_code, page.writing_since = "writing", None, _now()
    if page.id is None:
        await repo.add(db, page)
    page.task_run_id = await enqueue(
        db,
        task=WRITE_TASK,
        org_id=page.org_id,
        kind="diary.write",
        task_kwargs={
            "org_id": str(page.org_id),
            "user_id": str(page.user_id),
            "page_id": str(page.id),
            "automatic": automatic,
        },
    )
    await db.flush()


async def request_write(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, body: s.DiaryWrite
) -> UUID:
    if body.on > _now().astimezone(ZoneInfo(body.timezone)).date():
        raise ValidationFailed(
            "This day has not happened yet.", code="diary_future_date"
        )
    first, last = sources.period_of(body.period, body.on)
    key: dict[str, Any] = {"org_id": org_id, "user_id": user_id, "period": body.period}
    await repo.lock(db, **key, starts_on=first)
    page = await repo.find(db, **key, starts_on=first)
    if page is None:
        page = DiaryPage(
            **key, starts_on=first, ends_on=last, timezone=body.timezone, own_words=""
        )
    elif _status(page, _now())[0] == "writing":
        await db.commit()  # releases the lock
        return page.id
    page.timezone = body.timezone
    await _start(db, page, automatic=False)
    await db.commit()
    return page.id


async def edit_page(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    page_id: UUID,
    changes: s.DiaryPagePatch,
) -> s.DiaryPageOut:
    page = await _page(db, org_id=org_id, user_id=user_id, page_id=page_id)
    for name in changes.model_fields_set:
        value = getattr(changes, name)
        if name == "own_words":
            value = value or ""  # a sent null empties it
        elif value is not None and not value.strip():
            value = None  # a blank summary: the written one comes back
        # Postgres text cannot hold NUL
        setattr(page, name, value.replace("\x00", "") if value is not None else None)
    await db.commit()
    return _out(page)


async def delete_page(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, page_id: UUID
) -> None:
    if not await repo.remove(db, org_id=org_id, user_id=user_id, page_id=page_id):
        raise NotFound("This page is no longer in your diary.")
    await db.commit()


def _result(
    page: DiaryPage, found: s.Facts, told: s.Story | None, code: str | None
) -> dict[str, Any]:
    """The columns a finished job writes. A failed rewrite keeps the page as it was told."""
    values: dict[str, Any] = {"error_code": code, "writing_since": None}
    if code and _story(page) is not None:
        return {**values, "status": "failed"}
    data = {
        "facts": found.model_dump(mode="json"),
        "story": told.model_dump(mode="json") if told else None,
    }
    values |= {"data": data, "schema_version": SCHEMA_VERSION}
    if code:
        return {**values, "status": "failed"}
    return {
        **values,
        "status": "ready" if told else "quiet",
        "edited_summary": None,
        "written_at": _now(),
    }


async def _tell(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    user_id: UUID,
    period: s.Period,
    days: tuple[date, date],
    tz: ZoneInfo,
    found: s.Facts,
    earlier: list[str],
) -> tuple[s.Story | None, str | None]:
    """(story, failure code). One call, never retried (it is paid), no transaction held."""
    language = await identity.user_language(db, user_id)
    await db.commit()
    text = story.message(
        found, period=period, first=days[0], last=days[1], tz=tz, earlier=earlier
    )
    try:
        draft = await llm.generate(
            schema=story.DiaryDraft,
            system=with_language(SYSTEM_PROMPT, language),
            parts=[TextPart(text)],
            feature=PROMPT_VERSION,
        )
    except Exception as exc:  # noqa: BLE001  (anything becomes a safe code)
        await db.rollback()
        return None, exc.code if isinstance(exc, AppError) else "diary_failed"
    told = story.check(without_nul(draft), found, tz)
    return told, None if told else "diary_unverified"


async def write_page(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    page_id: UUID,
    task_run_id: UUID,
    automatic: bool,
) -> str | None:
    """The job: the facts, then the story when something was done. Returns the failure code."""
    page = await repo.get(db, org_id=org_id, user_id=user_id, page_id=page_id)
    if page is None or page.status != "writing" or page.task_run_id != task_run_id:
        return None  # deleted or asked again: no paid call
    tz = ZoneInfo(page.timezone)
    period = cast(s.Period, page.period)
    days = (page.starts_on, page.ends_on)
    found, earlier = await _gather(
        db, org_id=org_id, user_id=user_id, period=period,
        first=days[0], last=days[1], tz=tz,
    )  # fmt: skip
    told, code = None, None
    if found.counts:  # nothing done: a quiet page, no model call
        told, code = await _tell(
            db, llm, user_id=user_id, period=period, days=days, tz=tz,
            found=found, earlier=earlier,
        )  # fmt: skip
    page = await repo.get(db, org_id=org_id, user_id=user_id, page_id=page_id)
    if page is None:
        return code
    values = _result(page, found, told, code)
    done = await repo.finish(
        db, org_id=org_id, page_id=page_id, task_run_id=task_run_id, values=values
    )
    if done and automatic and values["status"] == "ready":
        await inbox.post(
            db,
            org_id=org_id,
            user_id=user_id,
            kind="diary_ready",
            params={"code": f"diary_{period}"},  # the period only, never content
            link=f"/diary/{page_id}",
        )
    await db.commit()
    return code


async def fail_page(
    db: AsyncSession, *, org_id: UUID, page_id: UUID, task_run_id: UUID, code: str
) -> None:
    """The job died before it could write anything."""
    values = {"status": "failed", "error_code": code, "writing_since": None}
    await repo.finish(
        db, org_id=org_id, page_id=page_id, task_run_id=task_run_id, values=values
    )
    await db.commit()


async def automatic_people(db: AsyncSession) -> list[tuple[UUID, UUID]]:
    """Across every org: the caller lifts row-level security (``privacy.diary_tick``)."""
    return await repo.automatic_people(db)


async def _wanted(
    db: AsyncSession,
    prefs: s.DiarySettings,
    *,
    org_id: UUID,
    user_id: UUID,
    today: date,
) -> list[s.Period]:
    """Sunday: the week. Last day of the month: the month. A full day: the day."""
    wanted: list[s.Period] = []
    if today.weekday() == 6:
        wanted.append("week")
    if (today + timedelta(days=1)).day == 1:
        wanted.append("month")
    if prefs.full_days:
        found, _ = await _gather(
            db, org_id=org_id, user_id=user_id, period="day",
            first=today, last=today, tz=ZoneInfo(prefs.timezone),
        )  # fmt: skip
        if sum(found.counts.values()) >= s.FULL_DAY:
            wanted.append("day")
    return wanted


async def tick(db: AsyncSession, *, org_id: UUID, user_id: UUID, now: datetime) -> int:
    """One person's automatic pages of today, once, from 20:00 their time. Never rewrites a page.
    The number of pages started."""
    prefs = await get_settings(db, org_id=org_id, user_id=user_id)
    local = now.astimezone(ZoneInfo(prefs.timezone))
    today = local.date()
    if local.hour < TICK_HOUR or not await repo.claim_tick(
        db, org_id=org_id, user_id=user_id, day=today
    ):
        return 0
    await db.commit()  # claimed: another worker finds it taken
    started = 0
    for period in await _wanted(db, prefs, org_id=org_id, user_id=user_id, today=today):
        first, last = sources.period_of(period, today)
        key: dict[str, Any] = {"org_id": org_id, "user_id": user_id, "period": period}
        await repo.lock(db, **key, starts_on=first)
        if await repo.find(db, **key, starts_on=first) is None:
            page = DiaryPage(
                **key, starts_on=first, ends_on=last, timezone=prefs.timezone, own_words=""
            )  # fmt: skip
            await _start(db, page, automatic=True)
            started += 1
        await db.commit()
    return started


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, Any]]]:
    return {
        "diary_pages": rows_as_dicts(await repo.all_pages(db, org_id=org_id)),
        "diary_settings": rows_as_dicts(await repo.all_prefs(db, org_id=org_id)),
    }
