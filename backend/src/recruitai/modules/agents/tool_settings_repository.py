"""All SQL for tool settings. Every query filters by org_id and binds the org first (row-level
security, ADR 0055)."""

from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.agents.models import ToolSetting


async def get_values(
    session: AsyncSession, *, org_id: UUID, tool_id: str
) -> dict[str, Any]:
    await bind_org(session, org_id)
    row = (
        await session.execute(
            select(ToolSetting.values).where(
                ToolSetting.org_id == org_id, ToolSetting.tool_id == tool_id
            )
        )
    ).scalar_one_or_none()
    return dict(row or {})


async def put_values(
    session: AsyncSession, *, org_id: UUID, tool_id: str, values: dict[str, Any]
) -> None:
    await bind_org(session, org_id)
    stmt = insert(ToolSetting).values(org_id=org_id, tool_id=tool_id, values=values)
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=["org_id", "tool_id"],
            set_={"values": values, "updated_at": func.now()},
        )
    )


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[ToolSetting]:
    await bind_org(session, org_id)
    rows = await session.execute(
        select(ToolSetting).where(ToolSetting.org_id == org_id)
    )
    return list(rows.scalars())
