"""GET /api/v1/tasks/{id}: reads the task_runs row, never Procrastinate internals."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import get_db
from recruitai.core.errors import NotFound, Unauthorized, problem_responses
from recruitai.core.tasks import TaskRun
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.documents import service as documents

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


class TaskStatusOut(BaseModel):
    status: str
    result_ref: str | None
    error_code: str | None
    # Set when a finished task produced a file: where the API sends it (needs the sign-in).
    download_url: str | None = None
    filename: str | None = None  # the name to save it under, for a data export


@router.get(
    "/{task_id}",
    response_model=TaskStatusOut,
    responses=problem_responses(Unauthorized, NotFound),
)
async def read_task(
    task_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TaskStatusOut:
    task_run = (
        await db.execute(
            select(TaskRun).where(TaskRun.id == task_id, TaskRun.org_id == ctx.org_id)
        )
    ).scalar_one_or_none()
    if task_run is None:
        raise NotFound("Task not found.")
    url, filename = await _file(db, task_run, ctx.org_id)
    return TaskStatusOut(
        status=task_run.status,
        result_ref=task_run.result_ref,
        error_code=task_run.error_code,
        download_url=url,
        filename=filename,
    )


async def _file(
    db: AsyncSession, task_run: TaskRun, org_id: UUID
) -> tuple[str | None, str | None]:
    """(path, name) of the file a done task made, when its ``result_ref`` is one of *this org's*
    documents. The lookup is org-scoped, so a ref to anyone else's file yields nothing."""
    if task_run.status != "done" or not task_run.result_ref:
        return None, None
    try:
        document = await documents.get_document(
            db, org_id=org_id, document_id=UUID(task_run.result_ref)
        )
    except (ValueError, NotFound):
        return None, None
    name = documents.export_filename() if document.kind == "export" else None
    return documents.content_path(document.id), name
