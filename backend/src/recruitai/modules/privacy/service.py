"""Data export (GDPR Art. 20), account deletion and retention sweeps. Each module exports its own
rows via ``service.export_data``; the document row is created only after the object is stored."""

import io
import json
import logging
import zipfile
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai import usage
from recruitai.config import get_settings
from recruitai.core import run_events, throttle
from recruitai.core.db import bind_org, bypass_rls, end_bypass_rls
from recruitai.core.email import EmailSender
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.export import rows_as_dicts
from recruitai.core.storage import Storage
from recruitai.core.tasks import enqueue, find_queued
from recruitai.modules.agents import tool_settings
from recruitai.modules.agents.connections import google
from recruitai.modules.agents.connections import servers as outside_tools
from recruitai.modules.agents.connections import updates as telegram_updates
from recruitai.modules.agents.flows import runs as agent_runs
from recruitai.modules.agents.flows import service as agent_flows
from recruitai.modules.agents.helpers import service as agents
from recruitai.modules.applications import service as applications
from recruitai.modules.calendar import service as calendar
from recruitai.modules.candidates import service as candidates
from recruitai.modules.coach import files as chat_files
from recruitai.modules.coach import ratings as coach_ratings
from recruitai.modules.coach import service as coach
from recruitai.modules.cvreview import service as cvreview
from recruitai.modules.diary import service as diary
from recruitai.modules.documents import rag
from recruitai.modules.documents import service as documents
from recruitai.modules.identity import service as identity
from recruitai.modules.jobs import service as jobs
from recruitai.modules.letters import service as letters
from recruitai.modules.matching import service as matching
from recruitai.modules.notes import service as notes
from recruitai.modules.radar import service as radar
from recruitai.modules.todos import service as todos
from recruitai.modules.work import service as work

logger = logging.getLogger(__name__)

EXPORT_TASK_KIND = "privacy.export_user_data"
EXPORT_MAX_BYTES = 256 * 1024 * 1024
_EXTENSIONS = {
    "application/pdf": ".pdf",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "text/plain": ".txt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
}


def _dump(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True)


EXPORT_TASK = (
    "privacy:export_user_data"  # registered by the worker (namespace "privacy")
)


async def request_export(db: AsyncSession, *, org_id: UUID, user_id: UUID) -> UUID:
    """Queue the export (atomic with its ``task_runs`` row, ADR 0017). Asking again while one
    is still queued returns that task: exports are heavy and must not pile up."""
    pending = await find_queued(db, org_id=org_id, kind=EXPORT_TASK_KIND)
    if pending is not None:
        return pending
    task_run_id = await enqueue(
        db,
        task=EXPORT_TASK,
        org_id=org_id,
        kind=EXPORT_TASK_KIND,
        task_kwargs={"org_id": str(org_id), "user_id": str(user_id)},
    )
    await db.commit()
    return task_run_id


async def build_export(
    db: AsyncSession,
    storage: Storage,
    *,
    org_id: UUID,
    user_id: UUID,
    now: datetime | None = None,
) -> UUID:
    """Build the caller's ZIP and store it as a ``documents`` row of kind ``export``.
    Returns the document id. The caller commits."""
    await bind_org(
        db, org_id
    )  # row-level security (ADR 0055): the export reads only this org
    data: dict[str, Any] = {
        "account": await identity.export_data(db, org_id=org_id, user_id=user_id)
    }
    data.update(await agent_flows.export_data(db, org_id=org_id))
    data.update(await tool_settings.export_data(db, org_id=org_id))
    data.update(await outside_tools.export_data(db, org_id=org_id))
    data.update(await telegram_updates.export_data(db, org_id=org_id))
    for module in (
        candidates,
        jobs,
        matching,
        letters,
        applications,
        calendar,
        coach,
        cvreview,
        diary,
        notes,
        documents,
        radar,
        agents,
        todos,
        work,
    ):
        data.update(await module.export_data(db, org_id=org_id))
    data["ai_usage"] = rows_as_dicts(await usage.export_rows(db, org_id=org_id))

    counts = {k: len(v) for k, v in data.items() if isinstance(v, list)}
    missing_files: list[str] = []
    with io.BytesIO() as spool:  # memory only: nothing spills to local disk
        with zipfile.ZipFile(spool, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, content in data.items():
                archive.writestr(f"{name}.json", _dump(content))
            async for document, blob in documents.iter_files(
                db, storage, org_id=org_id
            ):
                path = f"files/{document.kind}/{document.id}{_EXTENSIONS.get(document.mime, '')}"
                if blob is None:
                    missing_files.append(path)
                else:
                    archive.writestr(path, blob)
            async for file, blob in chat_files.iter_files(db, storage, org_id=org_id):
                path = f"files/chat/{file.conversation_id or file.work_id}/{file.id}{_EXTENSIONS.get(file.mime, '')}"
                if blob is None:
                    missing_files.append(path)
                else:
                    archive.writestr(path, blob)
            archive.writestr(
                "manifest.json",
                _dump(
                    {
                        "generated_at": (now or datetime.now(UTC)).isoformat(),
                        "counts": counts,
                        "missing_files": missing_files,
                    }
                ),
            )
        spool.seek(0)
        payload = spool.read()

    document = await documents.store_generated(
        db,
        storage,
        org_id=org_id,
        kind="export",
        data=payload,
        mime="application/zip",
        max_bytes=EXPORT_MAX_BYTES,
    )
    # The previous export is replaced, not accumulated (a stale archive is personal data too),
    # but only now that the new one is safely stored: a failure above leaves the old one intact.
    await documents.delete_generated(
        db, storage, org_id=org_id, kind="export", keep=document.id
    )
    return document.id


async def delete_account(
    db: AsyncSession,
    storage: Storage,
    *,
    user_id: UUID,
    delete_identity: Callable[[], Awaitable[None]],
) -> None:
    """Delete the account for good, in an order that is safe to retry: storage objects, then DB rows
    and queued jobs (one commit), then the Firebase identity last. ``delete_identity`` is passed in
    so this service never imports Firebase."""
    org_ids = await identity.owned_org_ids(db, user_id=user_id)
    await google.revoke_all(
        db, org_ids=org_ids
    )  # before the sealed tokens go with the rows
    for org_id in org_ids:
        await storage.delete_prefix(f"orgs/{org_id}/")
        await rag.delete_org(org_id)
    await identity.delete_account_rows(db, user_id=user_id, org_ids=org_ids)
    await db.commit()
    for org_id in org_ids:  # a paper a running job sent between the two steps above
        try:
            await rag.delete_org(org_id)
        except UpstreamUnavailable:
            logger.error("late library purge failed", extra={"org_id": str(org_id)})
    await delete_identity()


# Retention sweeps (ARCHITECTURE.md §11.2).
# Each takes ``now`` so tests drive a fake clock, and each only ever touches rows past its own
# threshold. None of them touches ``letters``: a draft letter is an ordinary letter, never swept.

INACTIVE_AFTER = timedelta(days=730)  # 24 months of no sign-in
FIRST_WARNING_AT = timedelta(days=700)  # 30 days before deletion
FINAL_WARNING_AT = timedelta(days=723)  # 7 days before deletion
MIN_WARNING_LEAD = timedelta(days=7)  # a warning is always followed by >= 7 days
AI_CALLS_KEPT = timedelta(days=395)  # 13 months
EXPORT_KEPT = timedelta(hours=24)
RADAR_RUNS_KEPT = timedelta(days=90)
FLOW_RUNS_KEPT = timedelta(days=30)  # helper run content (ADR 0031)
AUTHORITY_EVENTS_KEPT = timedelta(days=90)
RUN_EVENTS_KEPT = timedelta(days=30)  # live run steps (ADR 0057)
TOOL_CHECKS_KEPT = timedelta(days=7)  # health of outside tools (MCP servers, Google)
SWEEP_BATCH = 200
TELEGRAM_UPDATES_KEPT = timedelta(days=2)
DIARY_IDLE = timedelta(days=60)  # no automatic page for an account left alone


async def sweep_ai_calls(db: AsyncSession, *, now: datetime) -> int:
    deleted = await usage.delete_older_than(db, cutoff=now - AI_CALLS_KEPT)
    # rate-limit windows ride the same daily tick
    await throttle.sweep(db, cutoff=now - timedelta(days=1))
    await db.commit()
    return deleted


async def sweep_flow_runs(db: AsyncSession, *, now: datetime) -> int:
    # the authority audit trail rides this daily sweep (ADR 0054), across every org (ADR 0055)
    await bypass_rls(db)
    await outside_tools.sweep_checks(db, cutoff=now - TOOL_CHECKS_KEPT)
    await agents.sweep_authority_events(db, cutoff=now - AUTHORITY_EVENTS_KEPT)
    await run_events.sweep(db, cutoff=now - RUN_EVENTS_KEPT)
    return await agent_runs.sweep_old_runs(db, cutoff=now - FLOW_RUNS_KEPT)


async def fail_stale_sessions(db: AsyncSession, *, now: datetime) -> int:
    """Agent sessions whose worker died, across every org (ADR 0055)."""
    await bypass_rls(db)
    return await work.fail_stale(db, now=now)


async def diary_tick(db: AsyncSession, *, now: datetime) -> int:
    """Automatic diary pages (ADR 0077): the list of people is the one cross-org read; each is
    then ticked under their own org. Blocked or long absent accounts cost nothing."""
    if not get_settings().diary_enabled:
        return 0
    await bypass_rls(db)
    people = await diary.automatic_people(db)
    await end_bypass_rls(db)
    owners = await identity.active_owner_ids(
        db, org_ids=[org for org, _ in people], active_since=now - DIARY_IDLE
    )
    await db.commit()
    started = 0
    for org_id, user_id in people:
        if owners.get(org_id) != user_id:
            continue
        try:
            started += await diary.tick(db, org_id=org_id, user_id=user_id, now=now)
        except Exception as exc:  # noqa: BLE001  (one person never stops the others)
            await db.rollback()
            logger.error("diary tick failed", extra={"error_type": type(exc).__name__})
    return started


async def sweep_radar_runs(db: AsyncSession, *, now: datetime) -> int:
    return await radar.sweep_old_runs(db, cutoff=now - RADAR_RUNS_KEPT)


async def sweep_exports(db: AsyncSession, storage: Storage, *, now: datetime) -> int:
    # chat uploads never sent ride this hourly tick, across every org (ADR 0055, 0073)
    await bypass_rls(db)
    await chat_files.sweep_unsent(db, storage, now=now)
    await telegram_updates.sweep(db, cutoff=now - TELEGRAM_UPDATES_KEPT)
    await db.commit()
    return await documents.sweep_older_than(
        db, storage, kind="export", cutoff=now - EXPORT_KEPT
    )


async def sweep_job_search_cache(db: AsyncSession, *, now: datetime) -> int:
    return await jobs.sweep_cache(db, now=now)


async def sweep_inactive_accounts(
    db: AsyncSession,
    storage: Storage,
    email: EmailSender,
    *,
    now: datetime,
    delete_identity_for: Callable[[str], Callable[[], Awaitable[None]]],
) -> dict[str, int]:
    """Warn at 30 and 7 days before the 24-month mark, then delete: **never delete without a
    warning sent first, and never right after one.**

    A warning counts only if sent after the user's last activity; deletion needs the 7-day warning
    at least 7 days old. A failed email leaves the user unmarked: the next run retries."""
    result = {"warned": 0, "deleted": 0}
    users = await identity.inactive_users(
        db, idle_since=now - FIRST_WARNING_AT, limit=SWEEP_BATCH
    )
    for user in users:
        idle = now - user.last_active
        warned = user.warned_at
        final_sent = (
            warned is not None and warned >= user.last_active + FINAL_WARNING_AT
        )
        if (
            idle >= INACTIVE_AFTER
            and final_sent
            and warned is not None
            and now - warned >= MIN_WARNING_LEAD
        ):
            await delete_account(
                db,
                storage,
                user_id=user.id,
                delete_identity=delete_identity_for(user.firebase_uid),
            )
            result["deleted"] += 1
            continue
        first_sent = (
            warned is not None and warned >= user.last_active + FIRST_WARNING_AT
        )
        if idle >= FINAL_WARNING_AT and not final_sent:
            due = max(user.last_active + INACTIVE_AFTER, now + MIN_WARNING_LEAD)
        elif idle < FINAL_WARNING_AT and not first_sent:
            due = user.last_active + INACTIVE_AFTER
        else:
            continue  # already warned for this stage (or waiting out the 7 days)
        try:
            await email.send(
                user.email,
                "inactivity_warning",
                {
                    "days_left": max((due - now).days, 0),
                    "delete_on": due.date().isoformat(),
                    "language": user.language,
                },
            )
        except UpstreamUnavailable:
            continue  # not marked as warned: tried again on the next run
        await identity.mark_warned(db, user_id=user.id, at=now)
        await db.commit()
        result["warned"] += 1
    return result


async def answer_ratings(db: AsyncSession) -> list[dict[str, Any]]:
    """Counts over every org for the admins (ADR 0086): how many, never who or what was written."""
    await bypass_rls(db)
    rows = await coach_ratings.counts(db)
    await end_bypass_rls(db)
    return rows
