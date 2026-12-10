"""What a step receives (ADR 0031, isolation): only the ``map`` of its incoming, active edges, plus
the text typed on a tool step. Each hand-off is recorded for the run page."""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.errors import AppError
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import repository as flow_repo


def is_active(
    e: g.Edge, status: dict[UUID, str], outputs: dict[UUID, dict[str, Any]]
) -> bool:
    if status[e.from_.node] != "done":
        return False
    if e.from_.port in ("true", "false"):
        taken = "true" if outputs[e.from_.node].get("branch") else "false"
        return e.from_.port == taken
    return True


async def gather(
    db: AsyncSession,
    node: Any,
    incoming: list[g.Edge],
    active: list[g.Edge],
    outputs: dict[UUID, dict[str, Any]],
    *,
    org_id: UUID,
    run_id: UUID,
    nid: UUID,
) -> dict[str, str]:
    """The step's input values from its active edges (each hand-off recorded) and typed text."""
    # text typed on a step fills an input no link maps; a link owns its input, so one on a branch
    # not taken leaves the input empty and the step is skipped as before
    mapped = {m.input for e in incoming for m in e.map}
    values: dict[str, str] = (
        {k: v for k, v in node.fixed.items() if k not in mapped}
        if isinstance(node, g.ToolNode)
        else {}
    )
    linked: set[str] = set()
    for e in active:
        payload, truncated = g.render_map(e.map, outputs[e.from_.node])
        for key in payload:
            if key in linked:  # two live edges into one input: never guess which wins
                raise AppError(code="ambiguous_input")
        linked.update(payload)
        values.update(payload)
        await flow_repo.record_handoff(
            db,
            org_id=org_id,
            values={
                "run_id": run_id,
                "edge_id": e.id,
                "from_node": e.from_.node,
                "to_node": nid,
                "payload": payload,
                "truncated": truncated,
            },
        )
    return values
