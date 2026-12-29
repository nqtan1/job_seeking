"""Worker foundations: batch priority, stalled paid steps, the pdfium lock timeout."""

import threading

import pytest
from procrastinate.jobs import Status

from recruitai.core import pdfium
from recruitai.core.errors import AppError
from recruitai.core.tasks import BATCH, NEVER_RETRY, fail_stalled_steps
from recruitai.modules.identity import tasks as identity_tasks
from recruitai.modules.privacy import tasks as privacy_tasks
from recruitai.modules.radar import tasks as radar_tasks


def test_batch_tasks_have_low_priority() -> None:
    for bp, names in (
        (radar_tasks.blueprint, ("run_all", "retry_interrupted", "pause_inactive")),
        (privacy_tasks.blueprint, ("sweep_ai_calls", "fail_stale_sessions")),
        (identity_tasks.blueprint, ("send_application_reminders",)),
    ):
        for name in names:
            task = next(t for k, t in bp.tasks.items() if k.endswith(name))
            assert task.priority == BATCH < 0


async def test_stalled_paid_step_is_failed_not_retried() -> None:
    calls: list[tuple[object, Status]] = []
    asked: list[object] = []

    class Manager:
        async def get_stalled_jobs(self, **kw: object) -> list[object]:
            asked.append(kw["task_name"])
            return ["job"] if kw["task_name"] == NEVER_RETRY else []

        async def finish_job(
            self, job: object, status: Status, delete_job: bool
        ) -> None:
            calls.append((job, status))

    assert await fail_stalled_steps(Manager()) == 1
    assert calls == [("job", Status.FAILED)]
    # also the jobs that hold a lock: a killed worker must not keep Telegram silent for good
    assert asked == [
        NEVER_RETRY,
        "work:review_step",
        "coach:telegram_turn",
        "agents:poll_telegram",
    ]


def test_pdfium_lock_gives_up_instead_of_waiting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(pdfium, "WAIT_S", 0.05)
    held = threading.Event()
    release = threading.Event()

    def hold() -> None:
        with pdfium.lock:
            held.set()
            release.wait(2)

    t = threading.Thread(target=hold)
    t.start()
    held.wait(2)
    with pytest.raises(pdfium.PdfBusy) as err, pdfium.lock:
        pass
    assert isinstance(err.value, AppError) and isinstance(err.value, OSError)
    release.set()
    t.join()
    with pdfium.lock:  # free again
        pass
