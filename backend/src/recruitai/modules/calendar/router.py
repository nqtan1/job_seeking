"""HTTP only: ``GET /api/v1/calendar``, the person's calendar for the Day, Week and Month views."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import AwareDatetime, BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import get_db
from recruitai.core.errors import Unauthorized, ValidationFailed, problem_responses
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.calendar import service

router = APIRouter(prefix="/api/v1", tags=["calendar"])


class CalendarItem(BaseModel):
    id: str
    title: str
    starts_at: datetime
    ends_at: datetime
    source: Literal[
        "google", "block"
    ]  # their own Google event, or a block planned here
    status: Literal["busy", "proposed", "written"]
    # its color at Google, by Google's own name; null: the calendar's own color
    color: (
        Literal[
            "lavender", "sage", "grape", "flamingo", "banana", "tangerine",
            "peacock", "graphite", "blueberry", "basil", "tomato",
        ]
        | None
    ) = None  # fmt: skip


class CalendarOut(BaseModel):
    connected: bool  # Google was read: false = only planned blocks can show
    # why not: never connected, a link Google ended, or Google not answering now
    google: service.GoogleState
    items: list[CalendarItem]


@router.get(
    "/calendar",
    response_model=CalendarOut,
    responses=problem_responses(Unauthorized, ValidationFailed),
)
async def get_calendar(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    start: Annotated[AwareDatetime, Query(description="Range start, with a time zone")],
    end: Annotated[
        AwareDatetime, Query(description="Range end (at most 45 days after)")
    ],
) -> CalendarOut:
    """Your timed Google events and the blocks planned here between `start` and `end`, in time
    order. Google events are read live and never stored."""
    state, items = await service.calendar_range(
        db, org_id=ctx.org_id, user_id=ctx.user_id, start=start, end=end
    )
    return CalendarOut(
        connected=state == "on",
        google=state,
        items=[CalendarItem(**i) for i in items],
    )
