"""HTTP only (ADR 0054): an agent's level, standing permissions, pause and resume. Included by the
helpers router (prefix ``/api/v1``). Every route binds the org for row-level security first; the
owner changes authority; raising it (level 4, a permission, resuming) needs a recent sign-in,
lowering it (a lower level, revoking, pausing) does not."""

from typing import Annotated
from uuid import UUID

import firebase_admin
from fastapi import APIRouter, Depends, Header, Response
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.auth import get_firebase_app, require_recent_auth
from recruitai.core.db import bind_org, get_db
from recruitai.core.errors import (
    Conflict,
    Forbidden,
    NotFound,
    ReauthRequired,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.tenancy import OrgContext, get_org_context, require_role
from recruitai.modules.agents.helpers import authority as service
from recruitai.modules.agents.helpers.schemas import (
    AgentOut,
    LevelIn,
    PauseOut,
    PermissionIn,
    PermissionOut,
    PermissionPage,
)

Db = Annotated[AsyncSession, Depends(get_db)]


async def _bind(ctx: Annotated[OrgContext, Depends(get_org_context)], db: Db) -> None:
    await bind_org(db, ctx.org_id)


router = APIRouter(dependencies=[Depends(_bind)])
Person = Annotated[OrgContext, Depends(get_org_context)]
Owner = Annotated[OrgContext, Depends(require_role("owner"))]
STEP_UP = (ReauthRequired, Forbidden)  # 401 also covers a missing sign-in


@router.put(
    "/agents/{agent_id}/level",
    response_model=AgentOut,
    responses=problem_responses(*STEP_UP, NotFound, Conflict, ValidationFailed),
)
async def set_level(
    agent_id: UUID,
    body: LevelIn,
    ctx: Owner,
    db: Db,
    app: Annotated[firebase_admin.App, Depends(get_firebase_app)],
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> AgentOut:
    """Owner only. Takes effect at once, also at the next step of a run already going. Level 4
    (acts on its own within your permissions) asks you to sign in again first."""
    if body.level == 4:
        await require_recent_auth(app, settings, authorization)
    agent = await service.set_level(
        db, org_id=ctx.org_id, agent_id=agent_id, level=body.level
    )
    return AgentOut.of(agent)


@router.get(
    "/agents/pause-all",
    response_model=PauseOut,
    responses=problem_responses(Unauthorized),
)
async def pause_state(ctx: Person, db: Db) -> PauseOut:
    """Whether every agent is paused."""
    return PauseOut(paused_at=await service.paused_at(db, org_id=ctx.org_id))


@router.post(
    "/agents/pause-all",
    response_model=PauseOut,
    responses=problem_responses(Unauthorized),
)
async def pause_all(ctx: Person, db: Db) -> PauseOut:
    """Stops every agent from writing or acting, at its next step. Anyone in the workspace may
    pause; reading goes on."""
    at = await service.set_paused(db, org_id=ctx.org_id, paused=True)
    return PauseOut(paused_at=at)


@router.post(
    "/agents/resume-all",
    response_model=PauseOut,
    dependencies=[Depends(require_recent_auth)],
    responses=problem_responses(*STEP_UP),
)
async def resume_all(ctx: Owner, db: Db) -> PauseOut:
    """Owner only, after a recent sign-in: agents may write and act again, within their levels."""
    return PauseOut(
        paused_at=await service.set_paused(db, org_id=ctx.org_id, paused=False)
    )


@router.get(
    "/permissions",
    response_model=PermissionPage,
    responses=problem_responses(Unauthorized, Forbidden),
)
async def list_permissions(ctx: Owner, db: Db) -> PermissionPage:
    """Owner only: the standing permissions in force (not revoked, not expired), newest first."""
    rows = await service.list_permissions(db, org_id=ctx.org_id)
    return PermissionPage(
        items=[PermissionOut.model_validate(p) for p in rows], next=None
    )


@router.post(
    "/permissions",
    status_code=201,
    response_model=PermissionOut,
    dependencies=[Depends(require_recent_auth)],
    responses=problem_responses(*STEP_UP, NotFound, ValidationFailed),
)
async def create_permission(body: PermissionIn, ctx: Owner, db: Db) -> PermissionOut:
    """Owner only, after a recent sign-in. Lets agents at level 4 use one outside tool on one
    target without asking, up to ``daily_cap`` times a day (at most the tool's own limit), for at
    most 90 days."""
    permission = await service.create_permission(
        db, org_id=ctx.org_id, user_id=ctx.user_id, data=body
    )
    return PermissionOut.model_validate(permission)


@router.delete(
    "/permissions/{permission_id}",
    status_code=204,
    responses=problem_responses(Unauthorized, Forbidden, NotFound),
)
async def revoke_permission(permission_id: UUID, ctx: Owner, db: Db) -> Response:
    """Owner only; no new sign-in, so it is quick in an emergency. Takes effect at once: the next
    call asks you."""
    await service.revoke_permission(db, org_id=ctx.org_id, permission_id=permission_id)
    return Response(status_code=204)
