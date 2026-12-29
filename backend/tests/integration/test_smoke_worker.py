"""The post-deploy check of the worker, and the watch on a queue that does not empty, on a real queue."""

import asyncio

import psycopg
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from recruitai import smoke
from recruitai.core.tasks import PING, overdue_jobs


async def test_the_worker_check_needs_a_running_worker(queue, monkeypatch):
    monkeypatch.setattr(smoke, "build_app", lambda _settings: _same_queue(queue))

    @queue.app.task(name=PING)
    async def ping() -> None: ...

    with pytest.raises(TimeoutError):
        await smoke.worker(None, wait_s=1.5)  # type: ignore[arg-type]

    running = asyncio.create_task(
        queue.app.run_worker_async(install_signal_handlers=False, fetch_job_polling_interval=0.2)
    )  # fmt: skip
    try:
        await smoke.worker(None, wait_s=15)  # type: ignore[arg-type]
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)


def _same_queue(queue):
    import procrastinate

    return procrastinate.App(
        connector=procrastinate.PsycopgConnector(conninfo=queue.dsn)
    )


async def test_only_due_jobs_nobody_took_are_overdue(queue, queue_url):
    await queue.task.defer_async(label="old")
    await queue.task.defer_async(label="new")
    await queue.task.configure(schedule_in={"hours": 1}).defer_async(label="timer")
    with psycopg.connect(queue.dsn, autocommit=True) as conn:
        conn.execute(
            "UPDATE procrastinate_events SET at = now() - interval '20 minutes' "
            "WHERE job_id IN (SELECT id FROM procrastinate_jobs WHERE args->>'label' <> 'new')"
        )
    engine = create_async_engine(queue_url.set(drivername="postgresql+psycopg"))
    try:
        async with AsyncSession(engine) as session:
            assert await overdue_jobs(session) == 1
    finally:
        await engine.dispose()
