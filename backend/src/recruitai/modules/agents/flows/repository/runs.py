"""Runs: lifecycle, counts, claims and sweeps (base of the repository package)."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, bindparam, delete, func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core import run_events
from recruitai.core.db import rows_affected
from recruitai.core.run_events import RunEvent
from recruitai.modules.agents.flows.models import (
    Flow,
    FlowEffect,
    FlowRun,
    FlowRunHandoff,
    FlowRunStep,
    FlowVersion,
)

ACTIVE = ("queued", "running")
LIVE = (*ACTIVE, "waiting")  # a waiting run will still change: not ended, not deletable
MAX_WAITING_RUNS_PER_ORG = 10


# runs


async def create_run(
    session: AsyncSession, *, org_id: UUID, values: dict[str, Any]
) -> FlowRun:
    run = FlowRun(org_id=org_id, **values)
    session.add(run)
    await session.flush()
    await session.refresh(run)
    return run


async def get_run(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> FlowRun | None:
    return (
        await session.execute(
            select(FlowRun).where(FlowRun.id == run_id, FlowRun.org_id == org_id)
        )
    ).scalar_one_or_none()


async def find_run_by_key(
    session: AsyncSession, *, org_id: UUID, key: str
) -> FlowRun | None:
    return (
        await session.execute(
            select(FlowRun).where(
                FlowRun.org_id == org_id, FlowRun.idempotency_key == key
            )
        )
    ).scalar_one_or_none()


async def count_active_runs(session: AsyncSession, *, org_id: UUID) -> int:
    return (
        await session.execute(
            select(func.count())
            .select_from(FlowRun)
            .where(
                FlowRun.org_id == org_id,
                FlowRun.status.in_(ACTIVE),
                FlowRun.parent_run_id.is_(
                    None
                ),  # runs started by a for_each have their own cap
            )
        )
    ).scalar_one()


async def count_active_children(session: AsyncSession, *, org_id: UUID) -> int:
    return (
        await session.execute(
            select(func.count())
            .select_from(FlowRun)
            .where(
                FlowRun.org_id == org_id,
                FlowRun.status.in_(ACTIVE),
                FlowRun.trigger == "flow",
            )
        )
    ).scalar_one()


async def count_waiting_runs(session: AsyncSession, *, org_id: UUID) -> int:
    return (
        await session.execute(
            select(func.count())
            .select_from(FlowRun)
            .where(FlowRun.org_id == org_id, FlowRun.status == "waiting")
        )
    ).scalar_one()


async def list_runs(
    session: AsyncSession, *, org_id: UUID, flow_id: UUID, limit: int
) -> list[FlowRun]:
    return list(
        (
            await session.execute(
                select(FlowRun)
                .where(FlowRun.org_id == org_id, FlowRun.flow_id == flow_id)
                .order_by(FlowRun.created_at.desc(), FlowRun.id.desc())
                .limit(limit)
            )
        ).scalars()
    )


async def claim_run(session: AsyncSession, *, org_id: UUID, run_id: UUID) -> bool:
    """queued (or waiting and due) -> running, once: a duplicate or early delivery of the task finds
    nothing to claim."""
    result = await session.execute(
        update(FlowRun)
        .where(
            FlowRun.id == run_id,
            FlowRun.org_id == org_id,
            or_(
                FlowRun.status == "queued",
                and_(FlowRun.status == "waiting", FlowRun.wake_at <= func.now()),
            ),
        )
        .values(
            status="running",
            wake_at=None,
            started_at=func.coalesce(FlowRun.started_at, func.now()),
        )
    )
    return rows_affected(result) == 1


async def set_run(
    session: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    only_if: tuple[str, ...] | None = None,
    seen_updated_at: datetime | None = None,
    **values: Any,
) -> bool:
    """Update a run; with ``only_if`` the change applies only from those statuses (so a cancel can
    never overwrite a run that just finished), with ``seen_updated_at`` only if nobody touched the
    run since it was read. Returns whether a row changed."""
    stmt = update(FlowRun).where(FlowRun.id == run_id, FlowRun.org_id == org_id)
    if seen_updated_at is not None:
        stmt = stmt.where(FlowRun.updated_at == seen_updated_at)
    if only_if is not None:
        stmt = stmt.where(FlowRun.status.in_(only_if))
    result = await session.execute(stmt.values(**values))
    return rows_affected(result) == 1


async def touch_run(session: AsyncSession, *, org_id: UUID, run_id: UUID) -> None:
    """Heartbeat: a run that keeps moving is never taken for stuck."""
    await session.execute(
        update(FlowRun)
        .where(
            FlowRun.id == run_id, FlowRun.org_id == org_id, FlowRun.status == "running"
        )
        .values(updated_at=func.now())
    )


async def count_top_runs_since(
    session: AsyncSession, *, org_id: UUID, flow_id: UUID, since: datetime
) -> int:
    """Runs of this flow started since then, by a person or a schedule (not by a for_each)."""
    return (
        await session.execute(
            select(func.count())
            .select_from(FlowRun)
            .where(
                FlowRun.org_id == org_id,
                FlowRun.flow_id == flow_id,
                FlowRun.parent_run_id.is_(None),
                FlowRun.created_at >= since,
            )
        )
    ).scalar_one()


async def live_run_ids(
    session: AsyncSession, *, org_id: UUID, flow_id: UUID
) -> list[UUID]:
    """The flow's runs not ended yet, and those its for_each started."""
    own = select(FlowRun.id).where(FlowRun.org_id == org_id, FlowRun.flow_id == flow_id)
    rows = await session.scalars(
        select(FlowRun.id).where(
            FlowRun.org_id == org_id,
            FlowRun.status.in_(LIVE),
            or_(FlowRun.flow_id == flow_id, FlowRun.parent_run_id.in_(own)),
        )
    )
    return list(rows)


async def lock_org_runs(session: AsyncSession, *, org_id: UUID) -> None:
    """Serialize "count the live runs, then start one" per org (released at commit/rollback)."""
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(f"runs:{org_id}", 0)))
    )


async def fail_running_steps(
    session: AsyncSession, *, org_id: UUID, run_id: UUID, code: str
) -> None:
    """Mark the in-flight step failed, so the UI never shows a spinner on a run that ended."""
    await session.execute(
        update(FlowRunStep)
        .where(
            FlowRunStep.org_id == org_id,
            FlowRunStep.run_id == run_id,
            FlowRunStep.status.in_(("running", "waiting")),
        )
        .values(status="failed", error_code=code, finished_at=func.now())
    )


async def fail_active_run(
    session: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    code: str,
    older_than: datetime | None = None,
) -> bool:
    """End a queued or running run as failed (and its in-flight step). A finished or cancelled run
    is left alone; with ``older_than`` a run that moved since is left alone too (the sweep)."""
    stmt = update(FlowRun).where(
        FlowRun.id == run_id, FlowRun.org_id == org_id, FlowRun.status.in_(ACTIVE)
    )
    if older_than is not None:
        stmt = stmt.where(FlowRun.updated_at < older_than)
    result = await session.execute(
        stmt.values(status="failed", error_code=code, finished_at=func.now())
    )
    if rows_affected(result) != 1:
        return False
    await fail_running_steps(session, org_id=org_id, run_id=run_id, code=code)
    await announce_end(session, org_id=org_id, run_id=run_id, ok=False, code=code)
    return True


_NO_JOB = text("""NOT EXISTS (
    SELECT 1 FROM procrastinate_jobs j
    WHERE j.task_name = 'agents:run_flow' AND j.status IN ('todo', 'doing')
      AND j.args->>'run_id' = flow_runs.id::text)""")


async def stale_running(
    session: AsyncSession, *, cutoff: datetime
) -> list[tuple[UUID, UUID]]:
    """Active runs silent since ``cutoff``: running ones whose worker died, and queued ones whose
    job was lost. A queued run that still has a job only waits behind others."""
    rows = await session.execute(
        select(FlowRun.org_id, FlowRun.id).where(
            FlowRun.status.in_(ACTIVE),
            FlowRun.updated_at < cutoff,
            or_(FlowRun.status == "running", _NO_JOB),
        )
    )
    return [(o, r) for o, r in rows.all()]


async def fail_lost_waiting(
    session: AsyncSession, *, org_id: UUID, run_id: UUID, cutoff: datetime
) -> bool:
    """A waiting run whose wake-up job never came (lost): failed, so the user can resume it."""
    result = await session.execute(
        update(FlowRun)
        .where(
            FlowRun.id == run_id,
            FlowRun.org_id == org_id,
            FlowRun.status == "waiting",
            FlowRun.wake_at < cutoff,
        )
        .values(
            status="failed",
            error_code="wake_lost",
            wake_at=None,
            finished_at=func.now(),
        )
    )
    if rows_affected(result) != 1:
        return False
    await fail_running_steps(session, org_id=org_id, run_id=run_id, code="wake_lost")
    await announce_end(
        session, org_id=org_id, run_id=run_id, ok=False, code="wake_lost"
    )
    return True


async def lost_waiting(
    session: AsyncSession, *, cutoff: datetime
) -> list[tuple[UUID, UUID]]:
    rows = await session.execute(
        select(FlowRun.org_id, FlowRun.id).where(
            FlowRun.status == "waiting", FlowRun.wake_at < cutoff
        )
    )
    return [(o, r) for o, r in rows.all()]


async def expired_reviews(
    session: AsyncSession, *, cutoff: datetime
) -> list[tuple[UUID, UUID]]:
    """Runs waiting on a person since before ``cutoff``: waiting with no ``wake_at`` (a wait step
    always has one), untouched since they parked."""
    rows = await session.execute(
        select(FlowRun.org_id, FlowRun.id).where(
            FlowRun.status == "waiting",
            FlowRun.wake_at.is_(None),
            FlowRun.updated_at < cutoff,
        )
    )
    return [(o, r) for o, r in rows.all()]


async def expire_review(
    session: AsyncSession, *, org_id: UUID, run_id: UUID, cutoff: datetime
) -> tuple[UUID | None, UUID] | None:
    """Cancel a run whose review never came: (user id, flow id), or None if it was decided or
    cancelled meanwhile."""
    row = (
        await session.execute(
            update(FlowRun)
            .where(
                FlowRun.id == run_id,
                FlowRun.org_id == org_id,
                FlowRun.status == "waiting",
                FlowRun.wake_at.is_(None),
                FlowRun.updated_at < cutoff,
            )
            .values(
                status="cancelled", error_code="review_expired", finished_at=func.now()
            )
            .returning(FlowRun.user_id, FlowRun.flow_id)
        )
    ).one_or_none()
    if row is None:
        return None
    await fail_running_steps(
        session, org_id=org_id, run_id=run_id, code="review_expired"
    )
    await announce_end(
        session, org_id=org_id, run_id=run_id, ok=False, code="review_expired"
    )
    return row[0], row[1]


async def current_versions(
    session: AsyncSession, *, org_id: UUID
) -> dict[UUID, FlowVersion]:
    """The current version of every flow of the org, in one query."""
    rows = await session.execute(
        select(FlowVersion)
        .join(
            Flow,
            (Flow.id == FlowVersion.flow_id)
            & (Flow.current_version == FlowVersion.version),
        )
        .where(FlowVersion.org_id == org_id, Flow.org_id == org_id)
    )
    return {v.flow_id: v for v in rows.scalars()}


async def finish_run(
    session: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    status: str,
    error_code: str | None = None,
    result: dict[str, Any] | None = None,
) -> None:
    """Only from running: a cancel that landed meanwhile is never overwritten."""
    done = await session.execute(
        update(FlowRun)
        .where(
            FlowRun.id == run_id, FlowRun.org_id == org_id, FlowRun.status == "running"
        )
        .values(
            status=status,
            error_code=error_code,
            result=result,
            finished_at=func.now(),
        )
    )
    if rows_affected(done) == 1:
        await announce_end(
            session, org_id=org_id, run_id=run_id, ok=status == "done", code=error_code
        )


async def announce_end(
    session: AsyncSession, *, org_id: UUID, run_id: UUID, ok: bool, code: str | None
) -> None:
    """The last live event of a run: ``done``, or ``error`` with the reason code."""
    await run_events.emit(
        session,
        org_id=org_id,
        run_id=run_id,
        event_type="done" if ok else "error",
        step=run_events.step_payload(
            run_id, title="run", state="ok" if ok else "failed", reason=code
        ),
    )


async def all_for_org(
    session: AsyncSession, *, org_id: UUID
) -> tuple[
    list[Flow],
    list[FlowVersion],
    list[FlowRun],
    list[FlowRunStep],
    list[FlowRunHandoff],
]:
    async def rows(model: Any) -> list[Any]:
        return list(
            (
                await session.execute(select(model).where(model.org_id == org_id))
            ).scalars()
        )

    return (
        await rows(Flow),
        await rows(FlowVersion),
        await rows(FlowRun),
        await rows(FlowRunStep),
        await rows(FlowRunHandoff),
    )


async def delete_runs_older_than(session: AsyncSession, *, cutoff: datetime) -> int:
    """Ended runs only (steps and hand-offs go with them by cascade)."""
    result = await session.execute(
        delete(FlowRun).where(FlowRun.status.not_in(LIVE), FlowRun.created_at < cutoff)
    )
    return rows_affected(result)


async def delete_run(session: AsyncSession, *, org_id: UUID, run_id: UUID) -> bool:
    """An ended run for good, with the runs its for_each started (left behind, they would show up
    as results of their own). False while any of them, or the run that started it, is live. The
    effects stay, without a run (as a chat action's): they count in the daily caps."""
    parent = select(FlowRun.parent_run_id).where(
        FlowRun.org_id == org_id, FlowRun.id == run_id
    )
    family = (
        await session.execute(
            select(FlowRun.id, FlowRun.status, FlowRun.parent_run_id)
            .where(
                FlowRun.org_id == org_id,
                or_(
                    FlowRun.id == run_id,
                    FlowRun.parent_run_id == run_id,
                    FlowRun.id == parent.scalar_subquery(),
                ),
            )
            .order_by(FlowRun.id)
            .with_for_update()  # a resume waits, then finds no run
        )
    ).all()
    if any(status in LIVE for _, status, _ in family):
        return False
    ids = [i for i, _, parent_id in family if run_id in (i, parent_id)]
    await session.execute(
        update(FlowEffect)
        .where(FlowEffect.org_id == org_id, FlowEffect.run_id.in_(ids))
        .values(run_id=None)
    )
    await session.execute(  # no foreign key: they do not go by cascade
        delete(RunEvent).where(
            RunEvent.org_id == org_id,
            RunEvent.kind == "flow",
            RunEvent.run_id.in_(ids),
        )
    )
    await session.execute(
        delete(FlowRun).where(FlowRun.org_id == org_id, FlowRun.id.in_(ids))
    )
    return True


# the "all runs" page


async def list_org_runs(
    session: AsyncSession,
    *,
    org_id: UUID,
    status: str | None,
    flow_id: UUID | None,
    before_id: UUID | None,
    limit: int,
) -> list[tuple[FlowRun, str]]:
    """Newest first, with the flow's name. Ids are UUIDv7 (time-ordered, unique), so ``before_id`` =
    the last id seen pages exactly, even when two runs share a timestamp."""
    stmt = (
        select(FlowRun, Flow.name)
        .join(Flow, Flow.id == FlowRun.flow_id)
        .where(FlowRun.org_id == org_id, Flow.org_id == org_id)
    )
    if status:
        stmt = stmt.where(FlowRun.status == status)
    if flow_id:
        stmt = stmt.where(FlowRun.flow_id == flow_id)
    if before_id:
        stmt = stmt.where(FlowRun.id < before_id)
    rows = await session.execute(stmt.order_by(FlowRun.id.desc()).limit(limit))
    return [(r, name) for r, name in rows.all()]


# One grouped query for a page of runs: step counts, and the name of the step in progress (its
# agent's name, else its block id, else its node type) read from the run's version graph.
_PROGRESS = text("""
SELECT s.run_id, count(*),
       count(*) FILTER (WHERE s.status IN ('done', 'skipped')),
       max(coalesce(a.name, node.n->>'tool', node.n->>'type'))
         FILTER (WHERE s.status IN ('running', 'waiting'))
FROM flow_run_steps s
JOIN flow_runs r ON r.id = s.run_id AND r.org_id = :org
JOIN flow_versions v ON v.id = r.flow_version_id AND v.org_id = :org
LEFT JOIN LATERAL (
  SELECT e AS n FROM jsonb_array_elements(v.graph->'nodes') e
  WHERE s.status IN ('running', 'waiting') AND e->>'id' = s.node_id::text
) node ON true
LEFT JOIN agents a ON a.org_id = :org AND a.id::text = node.n->>'agent_id'
WHERE s.org_id = :org AND s.run_id IN :ids
GROUP BY s.run_id
""").bindparams(bindparam("ids", expanding=True))


async def run_progress(
    session: AsyncSession, *, org_id: UUID, run_ids: list[UUID]
) -> dict[UUID, tuple[int, int, str | None]]:
    """run id -> (steps, finished or skipped steps, the step in progress)."""
    if not run_ids:
        return {}
    rows = await session.execute(_PROGRESS, {"org": org_id, "ids": run_ids})
    return {run: (total, done, current) for run, total, done, current in rows.all()}


async def has_waiting_run(session: AsyncSession, *, schedule_id: UUID) -> bool:
    return (
        await session.execute(
            select(FlowRun.id)
            .where(FlowRun.schedule_id == schedule_id, FlowRun.status == "waiting")
            .limit(1)
        )
    ).first() is not None


async def ended_top_run(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> tuple[UUID | None, str, str | None, str] | None:
    """(user id, status, error code, flow name) of a top-level run that is done or failed, read
    from the database (not the session's copy); else None."""
    row = (
        await session.execute(
            select(FlowRun.user_id, FlowRun.status, FlowRun.error_code, Flow.name)
            .join(Flow, Flow.id == FlowRun.flow_id)
            .where(
                FlowRun.id == run_id,
                FlowRun.org_id == org_id,
                FlowRun.parent_run_id.is_(None),
                FlowRun.status.in_(("done", "failed")),
            )
        )
    ).one_or_none()
    return None if row is None else (row[0], row[1], row[2], row[3])


async def _family(session: AsyncSession, *, org_id: UUID, run_id: UUID) -> UUID:
    """The top run of a run's family (itself, or the for_each parent that started it), locked until
    commit: runs that end together look at the family one after the other."""
    parent_id = (
        await session.execute(
            select(func.coalesce(FlowRun.parent_run_id, FlowRun.id)).where(
                FlowRun.id == run_id, FlowRun.org_id == org_id
            )
        )
    ).scalar_one()
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(f"fan:{parent_id}", 0)))
    )
    return parent_id


async def ended_family(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> tuple[UUID, UUID | None, UUID] | None:
    """(top run, its user, its flow) once the top run is done and every run it started has ended,
    at least one of them done; else None. ``run_id`` is any of them."""
    parent_id = await _family(session, org_id=org_id, run_id=run_id)
    child = FlowRun.parent_run_id == parent_id
    live, done, total = (
        await session.execute(
            select(
                func.count().filter(FlowRun.status.in_(LIVE)),
                func.count().filter(FlowRun.status == "done"),
                func.count(),
            ).where(FlowRun.org_id == org_id, child)
        )
    ).one()
    if live or (total and not done):
        return None
    row = (
        await session.execute(
            select(FlowRun.id, FlowRun.user_id, FlowRun.flow_id).where(
                FlowRun.id == parent_id,
                FlowRun.org_id == org_id,
                FlowRun.status == "done",
            )
        )
    ).one_or_none()
    return None if row is None else (row[0], row[1], row[2])


async def started_runs(
    session: AsyncSession, *, org_id: UUID, parent_id: UUID
) -> list[tuple[dict[str, Any], str, dict[str, Any] | None]]:
    """(inputs, status, result) of each run a for_each started, in order."""
    rows = await session.execute(
        select(FlowRun.inputs, FlowRun.status, FlowRun.result)
        .where(FlowRun.org_id == org_id, FlowRun.parent_run_id == parent_id)
        .order_by(FlowRun.created_at, FlowRun.id)
    )
    return [(r[0], r[1], r[2]) for r in rows]


async def failed_children(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> tuple[UUID, UUID, str, int, int] | None:
    """(parent id, user id, parent flow name, failed, started) once a for_each parent and every
    run it started have ended and some of those failed; else None. ``run_id`` is any of them.
    The lock (released at commit) makes runs ending together look one after the other."""
    parent_id = await _family(session, org_id=org_id, run_id=run_id)
    child = FlowRun.parent_run_id == parent_id
    live, failed, total = (
        await session.execute(
            select(
                func.count().filter(FlowRun.status.in_(LIVE)),
                func.count().filter(child, FlowRun.status == "failed"),
                func.count().filter(child),
            ).where(FlowRun.org_id == org_id, or_(FlowRun.id == parent_id, child))
        )
    ).one()
    if live or not failed:
        return None
    user_id, name = (
        await session.execute(
            select(FlowRun.user_id, Flow.name)
            .join(Flow, Flow.id == FlowRun.flow_id)
            .where(FlowRun.id == parent_id, FlowRun.org_id == org_id)
        )
    ).one()
    return None if user_id is None else (parent_id, user_id, name, failed, total)


# A worker killed mid-run leaves its job "doing" for ever, and a job's lock (the for_each slots)
# is held as long as that. Only jobs of a dead worker whose run is no longer running.
_DEAD_JOBS = text("""
SELECT procrastinate_finish_job_v1(j.id, 'failed', false)
FROM procrastinate_jobs j
LEFT JOIN procrastinate_workers w ON w.id = j.worker_id
WHERE j.status = 'doing' AND j.task_name = 'agents:run_flow'
  AND (w.id IS NULL OR w.last_heartbeat < :cutoff)
  AND NOT EXISTS (
    SELECT 1 FROM flow_runs r
    WHERE r.org_id::text = j.args->>'org_id' AND r.id::text = j.args->>'run_id'
      AND r.status = 'running')
""")


async def release_dead_jobs(session: AsyncSession, *, cutoff: datetime) -> None:
    await session.execute(_DEAD_JOBS, {"cutoff": cutoff})


async def run_status(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> str | None:
    return (
        await session.execute(
            select(FlowRun.status).where(FlowRun.id == run_id, FlowRun.org_id == org_id)
        )
    ).scalar_one_or_none()
