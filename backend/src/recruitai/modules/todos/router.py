"""HTTP only: ``/api/v1/todos``, the person's own checklist on Today."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.todos import service
from recruitai.modules.todos.models import Todo

router = APIRouter(prefix="/api/v1/todos", tags=["todos"])
Ctx = Annotated[OrgContext, Depends(get_org_context)]
Db = Annotated[AsyncSession, Depends(get_db)]


class TodoIn(BaseModel):
    title: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=200,
            pattern=r"^[^\x00-\x1f]*$",
        ),
    ]
    # opened as a link: a path of this app only, never another site ("//host") or a script
    link: str | None = Field(
        None, max_length=1000, pattern=r"^/([^/\\\x00-\x20][^\\\x00-\x20]*)?$"
    )
    source: str | None = Field(
        None,
        max_length=200,
        pattern=r"^[A-Za-z0-9_:.-]+$",
        description="The line of another block it was taken from: the same one is not added twice.",
    )


class TodoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    link: str | None
    source: str | None
    done_at: datetime | None


class TodoDone(BaseModel):
    done: bool


@router.get("", response_model=list[TodoOut], responses=problem_responses(Unauthorized))
async def list_todos(ctx: Ctx, db: Db) -> list[Todo]:
    """Your open lines, and those you ticked in the last day, oldest first."""
    return await service.listed(db, org_id=ctx.org_id, user_id=ctx.user_id)


@router.post(
    "",
    status_code=201,
    response_model=TodoOut,
    responses=problem_responses(Unauthorized, ValidationFailed),
)
async def add_todo(body: TodoIn, ctx: Ctx, db: Db) -> Todo:
    return await service.add(
        db, org_id=ctx.org_id, user_id=ctx.user_id, **body.model_dump()
    )


@router.patch(
    "/{todo_id}", status_code=204, responses=problem_responses(Unauthorized, NotFound)
)
async def tick_todo(todo_id: UUID, body: TodoDone, ctx: Ctx, db: Db) -> Response:
    await service.set_done(
        db, org_id=ctx.org_id, user_id=ctx.user_id, todo_id=todo_id, done=body.done
    )
    return Response(status_code=204)


@router.delete(
    "/{todo_id}", status_code=204, responses=problem_responses(Unauthorized, NotFound)
)
async def delete_todo(todo_id: UUID, ctx: Ctx, db: Db) -> Response:
    await service.remove(db, org_id=ctx.org_id, user_id=ctx.user_id, todo_id=todo_id)
    return Response(status_code=204)
