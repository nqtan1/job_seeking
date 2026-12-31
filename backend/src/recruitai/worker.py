"""Procrastinate worker entrypoint. Its schema is separate from Alembic: apply it with
``python -m recruitai.core.queue_schema`` before the first run.
"""

import logging
from uuid import UUID

from recruitai import packs  # noqa: F401  registers every tool (ADR 0039)
from recruitai.ai.usage import used_today
from recruitai.config import get_settings
from recruitai.core.db import create_engine, create_session_factory
from recruitai.core.logging import configure_logging
from recruitai.core.observability import init_sentry
from recruitai.core.storage import get_storage
from recruitai.core.tasks import (
    BATCH,
    PING,
    build_app,
    fail_stalled_steps,
    mark_done,
    mark_failed,
    overdue_jobs,
)
from recruitai.modules.agents import tasks as agents_tasks
from recruitai.modules.coach import inbox as coach_inbox
from recruitai.modules.coach import made_files, reports, telegram_chat
from recruitai.modules.cvreview import tasks as cvreview_tasks
from recruitai.modules.diary import tasks as diary_tasks
from recruitai.modules.documents import tasks as documents_tasks
from recruitai.modules.identity import tasks as identity_tasks
from recruitai.modules.letters import tasks as letters_tasks
from recruitai.modules.privacy import tasks as privacy_tasks
from recruitai.modules.radar import tasks as radar_tasks
from recruitai.modules.work import tasks as work_tasks

logger = logging.getLogger(__name__)
settings = get_settings()
configure_logging(
    settings.log_level
)  # JSON, and httpx/urllib3 URLs (query strings) stay quiet
init_sentry(settings, "worker")
app = build_app(settings)

_engine = create_engine(settings, application_name="recruitai-worker")
session_factory = create_session_factory(_engine)
storage = get_storage(settings)

# Module tasks are defined on blueprints and registered here, under the module's namespace.
app.add_tasks_from(letters_tasks.blueprint, namespace="letters")
app.add_tasks_from(privacy_tasks.blueprint, namespace="privacy")
app.add_tasks_from(identity_tasks.blueprint, namespace="identity")
app.add_tasks_from(radar_tasks.blueprint, namespace="radar")
app.add_tasks_from(agents_tasks.blueprint, namespace="agents")
app.add_tasks_from(cvreview_tasks.blueprint, namespace="cvreview")
app.add_tasks_from(documents_tasks.blueprint, namespace="documents")
app.add_tasks_from(coach_inbox.blueprint, namespace="coach")
app.add_tasks_from(telegram_chat.blueprint, namespace="coach")
app.add_tasks_from(reports.blueprint, namespace="coach")
app.add_tasks_from(made_files.blueprint, namespace="chatfile")
app.add_tasks_from(work_tasks.blueprint, namespace="work")
app.add_tasks_from(diary_tasks.blueprint, namespace="diary")
# Bound to ``app`` now: these are the Task objects API code enqueues.
render_pdf = letters_tasks.render_pdf
export_user_data = privacy_tasks.export_user_data


@app.task(name="core.tasks.dummy")
async def dummy(task_run_id: str, should_fail: bool = False) -> None:
    """Proves enqueue -> worker -> task_runs end to end; used by no real feature."""
    async with session_factory() as session:
        if should_fail:
            await mark_failed(session, UUID(task_run_id), error_code="dummy_failure")
            raise RuntimeError("simulated dummy task failure")
        await mark_done(session, UUID(task_run_id))


@app.task(name=PING)
async def ping() -> None:
    """What ``recruitai.smoke`` waits for after a deploy."""


@app.periodic(cron="*/5 * * * *")
@app.task(name="core.tasks.watch", priority=50)  # before the jobs it counts
async def watch(timestamp: int) -> None:
    """Two things that go wrong without an error: a queue that does not empty, and a day's AI budget
    nearly spent. Each log line is an alert (infra/monitoring.tf)."""
    async with session_factory() as session:
        if late := await overdue_jobs(session):
            logger.warning("queue_backlog", extra={"jobs": late})
        _, spent = await used_today(session)
        if spent >= 0.8 * settings.ai_daily_tokens_global:
            logger.warning("ai_budget_high", extra={"units": spent})


@app.periodic(cron="*/5 * * * *")
@app.task(name="core.tasks.fail_stalled_steps", priority=BATCH)
async def fail_stalled(timestamp: int) -> None:
    await fail_stalled_steps(app.job_manager)
