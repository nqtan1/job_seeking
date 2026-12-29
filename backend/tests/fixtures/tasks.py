"""core/tasks.py fixtures.

Uses ``recruitai.worker.app`` itself: the task registry is per App instance, so another App
cannot find the deferred task. Procrastinate's schema lives in the shared migrated test DB
(ADR 0017), unlike tests/fixtures/queue.py's isolated database.
"""

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import httpx
import procrastinate
import pytest
from sqlalchemy import text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.modules.letters import tasks as letters_tasks
from recruitai.worker import app as worker_app


@pytest.fixture(scope="session")
async def task_app(migrated_test_db: URL) -> AsyncIterator[procrastinate.App]:
    # the queue's tables belong to the owner, as deployed; the worker only uses them
    dsn = migrated_test_db.set(drivername="postgresql")
    owner = procrastinate.App(
        connector=procrastinate.PsycopgConnector(
            conninfo=dsn.render_as_string(hide_password=False)
        )
    )
    async with owner.open_async():
        await owner.schema_manager.apply_schema_async()
    async with worker_app.open_async():
        yield worker_app


@pytest.fixture
def new_letter(
    task_app: procrastinate.App,
    db_session: AsyncSession,
    fake_llm: FakeLLMGateway,
    monkeypatch: pytest.MonkeyPatch,
) -> Callable[..., Awaitable[dict[str, Any]]]:
    """``POST /letters`` (202), then its worker task with the fake model; the new letter (or
    the failed task). With
    the rolled-back ``client`` the task runs inline on the test's session (the queue cannot see
    uncommitted jobs); with ``committed=True`` (``real_client``) the real worker runs it."""
    monkeypatch.setattr(
        "recruitai.ai.dependencies.build_llm_gateway", lambda *a, **k: fake_llm
    )

    async def run(
        client: httpx.AsyncClient,
        headers: dict[str, str],
        body: dict[str, Any],
        *,
        committed: bool = False,
    ) -> dict[str, Any]:
        accepted = await client.post("/api/v1/letters", headers=headers, json=body)
        assert accepted.status_code == 202, accepted.text
        task_id = accepted.json()["task_id"]
        if committed:
            await task_app.run_worker_async(wait=False, install_signal_handlers=False)
        else:
            job = (
                await db_session.execute(
                    text(
                        "SELECT id, args FROM procrastinate_jobs"
                        " WHERE args->>'task_run_id' = :t"
                    ),
                    {"t": task_id},
                )
            ).one()

            @asynccontextmanager
            async def same_session() -> AsyncIterator[AsyncSession]:
                yield db_session

            monkeypatch.setattr("recruitai.worker.session_factory", same_session)
            context = SimpleNamespace(job=SimpleNamespace(id=job.id))
            await letters_tasks.generate(context, **job.args)
        done = (await client.get(f"/api/v1/tasks/{task_id}", headers=headers)).json()
        if done["status"] != "done":
            return done  # the failed task: its fixed error code
        got = await client.get(f"/api/v1/letters/{done['result_ref']}", headers=headers)
        letter: dict[str, Any] = got.json()
        return letter

    return run
