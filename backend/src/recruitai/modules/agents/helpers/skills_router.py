"""HTTP only (ADR 0062): the skills of an org's agents. Included by the helpers router (prefix
``/api/v1``). Every route binds the org for row-level security first; anyone in the org reads,
the owner writes. No recent sign-in: a skill cannot raise what an agent may do."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org, get_db
from recruitai.core.errors import (
    Conflict,
    Forbidden,
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.tenancy import OrgContext, get_org_context, require_role
from recruitai.modules.agents.helpers import skills as service
from recruitai.modules.agents.helpers.schemas import (
    SkillCreate,
    SkillList,
    SkillOut,
    SkillPatch,
)

Db = Annotated[AsyncSession, Depends(get_db)]


async def _bind(ctx: Annotated[OrgContext, Depends(get_org_context)], db: Db) -> None:
    await bind_org(db, ctx.org_id)


router = APIRouter(dependencies=[Depends(_bind)])
Person = Annotated[OrgContext, Depends(get_org_context)]
Owner = Annotated[OrgContext, Depends(require_role("owner"))]


@router.get(
    "/skills", response_model=SkillList, responses=problem_responses(Unauthorized)
)
async def list_skills(ctx: Person, db: Db) -> SkillList:
    """Every skill of the organisation (at most 30), by name."""
    return SkillList(items=await service.list_all(db, org_id=ctx.org_id))


@router.post(
    "/skills",
    status_code=201,
    response_model=SkillOut,
    responses=problem_responses(
        Unauthorized, Forbidden, NotFound, Conflict, ValidationFailed
    ),
)
async def create_skill(body: SkillCreate, ctx: Owner, db: Db) -> SkillOut:
    """Owner only. At most 30 skills, 3 turned on per agent and 2 for every agent."""
    return await service.create(db, org_id=ctx.org_id, body=body)


@router.patch(
    "/skills/{skill_id}",
    response_model=SkillOut,
    responses=problem_responses(
        Unauthorized, Forbidden, NotFound, Conflict, ValidationFailed
    ),
)
async def patch_skill(skill_id: UUID, body: SkillPatch, ctx: Owner, db: Db) -> SkillOut:
    """Owner only. New instructions make a new version and need based_on; if the skill
    changed since you opened it you get a conflict."""
    return await service.patch(db, org_id=ctx.org_id, skill_id=skill_id, body=body)


@router.delete(
    "/skills/{skill_id}",
    status_code=204,
    responses=problem_responses(Unauthorized, Forbidden, NotFound),
)
async def delete_skill(skill_id: UUID, ctx: Owner, db: Db) -> Response:
    """Owner only. Its versions are deleted with it."""
    await service.delete(db, org_id=ctx.org_id, skill_id=skill_id)
    return Response(status_code=204)
