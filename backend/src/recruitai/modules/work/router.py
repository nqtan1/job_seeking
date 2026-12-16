"""HTTP only: works, the messages that start agent sessions on them, a session's steps and the
person's review of a waiting step, and the sources a work cited. A session's steps stream live
from ``GET /runs/session/{id}/events``."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.dependencies import get_llm_gateway
from recruitai.ai.gateway import LLMGateway
from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    Conflict,
    Forbidden,
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import limit_ai
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.work import service
from recruitai.modules.work.schemas import (
    ClaimsOut,
    ReviewEdit,
    ReviewOut,
    ReviewReject,
    SessionIn,
    SessionStarted,
    SessionStepOut,
    SourcesOut,
    WorkDetail,
    WorkIn,
    WorkOut,
    WorksOut,
)

router = APIRouter(prefix="/api/v1", tags=["work"])

Ctx = Annotated[OrgContext, Depends(get_org_context)]
Db = Annotated[AsyncSession, Depends(get_db)]
Llm = Annotated[LLMGateway, Depends(get_llm_gateway)]
Cursor = Annotated[UUID | None, Query(description="The previous answer's `next`.")]
Limit = Annotated[int, Query(ge=1, le=50)]
_404 = problem_responses(Unauthorized, NotFound)
# a message or a decision on a step leads to model calls (the next steps, a tool's own)
_SPENDS = [Depends(verify_app_check), Depends(limit_ai)]
_REVIEW = problem_responses(Unauthorized, Forbidden, NotFound, Conflict)


@router.get(
    "/works",
    response_model=WorksOut,
    responses=problem_responses(Unauthorized, ValidationFailed),
)
async def list_works(
    ctx: Ctx, db: Db, cursor: Cursor = None, limit: Limit = 20
) -> WorksOut:
    """Your works, newest first. Pass the previous answer's `next` as `cursor` for more."""
    return await service.list_works(db, org_id=ctx.org_id, cursor=cursor, limit=limit)


@router.post(
    "/works",
    status_code=status.HTTP_201_CREATED,
    response_model=WorkOut,
    responses=problem_responses(Unauthorized),
)
async def create_work(body: WorkIn, ctx: Ctx, db: Db) -> WorkOut:
    """Start a piece of work: a title, and a group to file it under."""
    work = await service.create_work(
        db, org_id=ctx.org_id, user_id=ctx.user_id, title=body.title, group=body.group
    )
    return service.work_out(work)


@router.get("/works/{work_id}", response_model=WorkDetail, responses=_404)
async def get_work(work_id: UUID, ctx: Ctx, db: Db) -> WorkDetail:
    """One work with its newest messages and sessions."""
    return await service.get_work(db, org_id=ctx.org_id, work_id=work_id)


@router.post(
    "/works/{work_id}/messages",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=SessionStarted,
    dependencies=_SPENDS,
    responses=problem_responses(Unauthorized, NotFound, Conflict),
)
async def post_message(
    work_id: UUID, body: SessionIn, ctx: Ctx, db: Db
) -> SessionStarted:
    """Ask an agent to work on it: your message starts a session that runs step by step in the
    background and reads the work's earlier messages. Watch its steps live with the session's
    events. While the last session still runs (`session_running`) or waits for your review
    (`review_pending`), answer that first."""
    session_id, task_id = await service.post_message(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        work_id=work_id,
        message=body.message,
        agent_id=body.agent_id,
    )
    return SessionStarted(session_id=session_id, task_id=task_id)


@router.get(
    "/works/{work_id}/claims",
    response_model=ClaimsOut,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def list_claims(
    work_id: UUID, ctx: Ctx, db: Db, cursor: Cursor = None, limit: Limit = 20
) -> ClaimsOut:
    """What the work's agent stated from its sources, oldest first. Each claim lists the sources it
    quotes; `verified` is false when a quote was not found in its source (shown as not checked)."""
    return await service.claims(
        db, org_id=ctx.org_id, work_id=work_id, cursor=cursor, limit=limit
    )


@router.get(
    "/works/{work_id}/sources",
    response_model=SourcesOut,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def list_sources(
    work_id: UUID, ctx: Ctx, db: Db, cursor: Cursor = None, limit: Limit = 20
) -> SourcesOut:
    """The quotes the work's agent kept, oldest first: web pages it read, and library items with
    the page and lines the reader highlights."""
    return await service.sources(
        db, org_id=ctx.org_id, work_id=work_id, cursor=cursor, limit=limit
    )


@router.get(
    "/sessions/{session_id}/steps", response_model=list[SessionStepOut], responses=_404
)
async def list_steps(session_id: UUID, ctx: Ctx, db: Db) -> list[SessionStepOut]:
    """Every step of a session in order: the tool, what it was given, its outcome and why."""
    return await service.steps(db, org_id=ctx.org_id, session_id=session_id)


@router.post(
    "/sessions/{session_id}/approve",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ReviewOut,
    dependencies=_SPENDS,
    responses=_REVIEW,
)
async def approve_step(session_id: UUID, ctx: Ctx, db: Db, llm: Llm) -> ReviewOut:
    """Approve the step waiting for you: it runs now, then the session goes on. Only the person
    who started the session or an owner may decide; a step is decided once
    (`session_not_waiting`)."""
    return await service.approve(
        db, llm, org_id=ctx.org_id, user_id=ctx.user_id, role=ctx.role,
        session_id=session_id,
    )  # fmt: skip


@router.post(
    "/sessions/{session_id}/edit",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ReviewOut,
    dependencies=_SPENDS,
    responses=problem_responses(
        Unauthorized, Forbidden, NotFound, Conflict, ValidationFailed
    ),
)
async def edit_step(
    session_id: UUID, body: ReviewEdit, ctx: Ctx, db: Db, llm: Llm
) -> ReviewOut:
    """Change what the waiting step gives its tool (only the tool's own inputs), then approve it."""
    return await service.approve(
        db, llm, org_id=ctx.org_id, user_id=ctx.user_id, role=ctx.role,
        session_id=session_id, inputs={a.name: a.value for a in body.inputs},
    )  # fmt: skip


@router.post(
    "/sessions/{session_id}/reject",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ReviewOut,
    dependencies=_SPENDS,
    responses=_REVIEW,
)
async def reject_step(
    session_id: UUID, body: ReviewReject, ctx: Ctx, db: Db
) -> ReviewOut:
    """Reject the step waiting for you: it never runs, and the session goes on without it (the
    agent reads your note)."""
    return await service.reject(
        db, org_id=ctx.org_id, user_id=ctx.user_id, role=ctx.role,
        session_id=session_id, note=body.note,
    )  # fmt: skip
