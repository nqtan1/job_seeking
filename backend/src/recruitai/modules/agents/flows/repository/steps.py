"""Steps and hand-offs of a run."""

from typing import Any
from uuid import UUID

from sqlalchemy import func, select, type_coerce, update
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core import run_events
from recruitai.core.db import rows_affected
from recruitai.modules.agents.flows.models import (
    FlowRunHandoff,
    FlowRunStep,
)

# step status -> the state the live stream shows (skipped and pending are not events)
_STATES = {"running": "running", "waiting": "waiting", "done": "ok", "failed": "failed"}


# (node type, tool id) of a step's graph node: the engine passes it, the event's title comes from it
NodeLabel = tuple[str, str | None]


async def _announce(
    session: AsyncSession,
    *,
    org_id: UUID,
    run_id: UUID,
    step_id: UUID,
    node_id: UUID,
    status: str,
    reason: str | None,
    label: NodeLabel,
) -> None:
    """One live event for a step that changed state, in the same transaction as the change."""
    state = _STATES.get(status)
    if state is None:
        return
    node_type, tool = label
    step = run_events.step_payload(  # node_id: the editor places it on its graph step
        step_id, title=tool or node_type, state=state, tool=tool, node=node_id,
        reason=reason,
    )  # fmt: skip
    kind = "review" if status == "waiting" and tool == "review" else "step"
    await run_events.emit(
        session, org_id=org_id, run_id=run_id, event_type=kind, step=step
    )


# steps and hand-offs


async def create_steps(
    session: AsyncSession, *, org_id: UUID, run_id: UUID, node_ids: list[UUID]
) -> None:
    session.add_all(
        FlowRunStep(org_id=org_id, run_id=run_id, node_id=n, position=i)
        for i, n in enumerate(node_ids)
    )
    await session.flush()


async def list_steps(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> list[FlowRunStep]:
    return list(
        (
            await session.execute(
                select(FlowRunStep)
                .where(FlowRunStep.org_id == org_id, FlowRunStep.run_id == run_id)
                .order_by(FlowRunStep.position)
            )
        ).scalars()
    )


async def claim_step(
    session: AsyncSession, *, org_id: UUID, step_id: UUID, label: NodeLabel
) -> int | None:
    """Pending → running; returns this claim's ``attempt`` (pass it to every later write), or None
    if another worker has the step."""
    result = await session.execute(
        update(FlowRunStep)
        .where(
            FlowRunStep.id == step_id,
            FlowRunStep.org_id == org_id,
            FlowRunStep.status == "pending",
        )
        .values(
            status="running", started_at=func.now(), attempt=FlowRunStep.attempt + 1
        )
        .returning(FlowRunStep.attempt, FlowRunStep.run_id, FlowRunStep.node_id)
    )
    row = result.first()
    if row is None:
        return None
    await _announce(
        session, org_id=org_id, run_id=row.run_id, step_id=step_id,
        node_id=row.node_id, status="running", reason=None, label=label,
    )  # fmt: skip
    return int(row.attempt)


async def set_step(
    session: AsyncSession,
    *,
    org_id: UUID,
    step_id: UUID,
    label: NodeLabel,
    only_if: tuple[str, ...] | None = None,
    attempt: int | None = None,
    **values: Any,
) -> bool:
    """Update a step; with ``only_if`` only from those statuses and with ``attempt`` only for that
    claim, so a worker that lost its step (the run was resumed and the step claimed again under
    it) cannot overwrite the new worker's result."""
    stmt = update(FlowRunStep).where(
        FlowRunStep.id == step_id, FlowRunStep.org_id == org_id
    )
    if only_if is not None:
        stmt = stmt.where(FlowRunStep.status.in_(only_if))
    if attempt is not None:
        stmt = stmt.where(FlowRunStep.attempt == attempt)
    row = (
        await session.execute(
            stmt.values(**values).returning(FlowRunStep.run_id, FlowRunStep.node_id)
        )
    ).first()
    if row is None:
        return False
    if "status" in values:
        await _announce(
            session, org_id=org_id, run_id=row.run_id, step_id=step_id,
            node_id=row.node_id, status=values["status"], reason=values.get("error_code"),
            label=label,
        )  # fmt: skip
    return True


async def append_step_event(
    session: AsyncSession,
    *,
    org_id: UUID,
    step_id: UUID,
    attempt: int,
    event: dict[str, Any],
) -> bool:
    """Append one event in SQL (no read-modify-write), only for the claim that owns the step
    while it runs (a failed or finished step gets no more events)."""
    result = await session.execute(
        update(FlowRunStep)
        .where(
            FlowRunStep.id == step_id,
            FlowRunStep.org_id == org_id,
            FlowRunStep.attempt == attempt,
            FlowRunStep.status == "running",
        )
        .values(
            events=FlowRunStep.events.op("||", return_type=JSONB)(
                type_coerce([event], JSONB)
            )
        )
    )
    return rows_affected(result) == 1


async def reset_unfinished_steps(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> None:
    """Failed or interrupted (running) steps go back to pending; done/skipped keep their output."""
    await session.execute(
        update(FlowRunStep)
        .where(
            FlowRunStep.org_id == org_id,
            FlowRunStep.run_id == run_id,
            FlowRunStep.status.in_(("failed", "running")),
        )
        .values(
            status="pending",
            error_code=None,
            started_at=None,
            finished_at=None,
            output=None,
            model=None,
            latency_ms=None,
            events=[],
            attempt=FlowRunStep.attempt + 1,  # the old claim can no longer write
        )
    )


async def skip_pending_steps(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> None:
    """A rejected review ends the run: nothing after it will happen."""
    await session.execute(
        update(FlowRunStep)
        .where(
            FlowRunStep.org_id == org_id,
            FlowRunStep.run_id == run_id,
            FlowRunStep.status == "pending",
        )
        .values(status="skipped")
    )


async def record_handoff(
    session: AsyncSession, *, org_id: UUID, values: dict[str, Any]
) -> None:
    """Idempotent per (run, edge): a resumed step re-records the same hand-off."""
    stmt = (
        pg_insert(FlowRunHandoff)
        .values(org_id=org_id, **values)
        .on_conflict_do_update(
            index_elements=["run_id", "edge_id"],
            set_={"payload": values["payload"], "truncated": values["truncated"]},
        )
    )
    await session.execute(stmt)


async def list_handoffs(
    session: AsyncSession, *, org_id: UUID, run_id: UUID
) -> list[FlowRunHandoff]:
    return list(
        (
            await session.execute(
                select(FlowRunHandoff)
                .where(FlowRunHandoff.org_id == org_id, FlowRunHandoff.run_id == run_id)
                .order_by(FlowRunHandoff.created_at, FlowRunHandoff.id)
            )
        ).scalars()
    )
