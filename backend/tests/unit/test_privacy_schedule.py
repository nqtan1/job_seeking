"""The retention sweeps and the daily reminder digest are registered as periodic tasks on the worker app."""

from recruitai.worker import app


def test_the_sweeps_reminders_and_radar_are_scheduled_on_the_worker():
    scheduled = {p.task.name for p in app.periodic_registry.periodic_tasks.values()}
    assert scheduled == {
        "privacy:sweep_job_search_cache",
        "privacy:sweep_exports",
        "privacy:sweep_ai_calls",
        "privacy:sweep_inactive_accounts",
        "privacy:sweep_radar_runs",
        "privacy:sweep_flow_runs",
        "privacy:fail_stale_sessions",
        "privacy:sweep_stale_tasks",
        "privacy:diary_tick",
        "identity:send_application_reminders",
        "radar:run_all",
        "radar:retry_interrupted",
        "radar:pause_inactive",
        "agents:fail_stale_runs",
        "agents:run_due_schedules",
        "agents:poll_telegram",
        "agents:check_google_links",
        "core.tasks.fail_stalled_steps",
        "core.tasks.watch",
    }


def test_daily_tasks_run_while_a_part_time_worker_is_up():
    """infra/schedule.tf may stop the worker outside 09:00-19:00 UTC; a tick over 10 minutes late is dropped."""
    from datetime import UTC, datetime

    opening = datetime(2026, 1, 1, 8, 59, tzinfo=UTC)
    for periodic in app.periodic_registry.periodic_tasks.values():
        tick = periodic.croniter.get_next(datetime, start_time=opening)
        assert tick.date() == opening.date() and 9 <= tick.hour < 19, periodic.task.name
