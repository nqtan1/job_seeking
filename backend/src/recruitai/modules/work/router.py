"""HTTP only: works and the agent sessions on them. The session's steps stream from
``GET /runs/session/{id}/events``."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import get_db
from recruitai.core.errors import NotFound, Unauthorized, problem_responses
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.work import service
from recruitai.modules.work.schemas import SessionIn, SessionStarted, WorkIn, WorkOut

router = APIRouter(prefix="/api/v1/works", tags=["work"])

Ctx = Annotated[OrgContext, Depends(get_org_context)]
Db = Annotated[AsyncSession, Depends(get_db)]


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=WorkOut,
    responses=problem_responses(Unauthorized),
)
async def create_work(body: WorkIn, ctx: Ctx, db: Db) -> WorkOut:
    """Start a piece of work: a title, and a group to file it under."""
    work = await service.create_work(
        db, org_id=ctx.org_id, user_id=ctx.user_id, title=body.title, group=body.group
    )
    return WorkOut.model_validate(
        {
            "id": work.id,
            "title": work.title,
            "group": work.group_name,
            "status": work.status,
            "created_at": work.created_at,
        }
    )


@router.post(
    "/{work_id}/sessions",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=SessionStarted,
    responses=problem_responses(Unauthorized, NotFound),
)
async def start_session(
    work_id: UUID, body: SessionIn, ctx: Ctx, db: Db
) -> SessionStarted:
    """Ask an agent to work on it: your message starts a session that runs step by step in the
    background. Watch its steps live with the session's events."""
    session_id, task_id = await service.start(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        work_id=work_id,
        message=body.message,
        agent_id=body.agent_id,
    )
    return SessionStarted(session_id=session_id, task_id=task_id)
