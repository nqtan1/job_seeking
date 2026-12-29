"""HTTP for the files of a chat (ADR 0073). A file is reached only through its conversation."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Request, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.file_response import file_response
from recruitai.core.ratelimit import rate_limit
from recruitai.core.storage import Storage, get_storage_dependency
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.coach import files
from recruitai.modules.coach.filetext import MAX_BYTES
from recruitai.modules.coach.schemas import ChatFileDetail, ChatFileOut

router = APIRouter(
    prefix="/api/v1/coach/conversations/{conversation_id}/files", tags=["coach"]
)


@router.post(
    "",
    status_code=201,
    operation_id="upload_chat_file",  # names the form in the OpenAPI types too
    response_model=ChatFileOut,
    # reading an image or a PDF is CPU work; apart from ``limit_ai``, which the message then uses
    dependencies=[
        Depends(verify_app_check),
        Depends(rate_limit("chat_files", limit=20)),
    ],
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def upload_file(
    conversation_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    storage: Annotated[Storage, Depends(get_storage_dependency)],
    file: Annotated[UploadFile, File()],
) -> ChatFileOut:
    """Add an image, a PDF, a Word file, Markdown or text to this chat; send it with a message's
    ``file_ids``. One that is never sent is deleted after a day."""
    kept = await files.save(
        db,
        storage,
        files.Home(ctx.org_id, conversation_id),
        # at most one byte over the limit: a huge upload is refused without being read into memory
        data=await file.read(MAX_BYTES + 1),
        filename=file.filename,
    )
    return ChatFileOut.model_validate(kept, from_attributes=True)


@router.get(
    "/{file_id}",
    response_model=ChatFileDetail,
    responses=problem_responses(Unauthorized, NotFound),
)
async def read_file(
    conversation_id: UUID,
    file_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    request: Request,
) -> ChatFileDetail:
    file = await files.get(db, files.Home(ctx.org_id, conversation_id), file_id)
    return files.detail(file, f"{request.url.path}/content")


@router.get(
    "/{file_id}/content",
    operation_id="read_chat_file_content",
    response_class=Response,
    responses=problem_responses(Unauthorized, NotFound),
)
async def read_content(
    conversation_id: UUID,
    file_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    storage: Annotated[Storage, Depends(get_storage_dependency)],
) -> Response:
    """The file itself, for its signed-in owner."""
    file = await files.get(db, files.Home(ctx.org_id, conversation_id), file_id)
    return await file_response(storage, file.storage_key, file.mime)


@router.delete(
    "/{file_id}",
    status_code=204,
    responses=problem_responses(Unauthorized, NotFound),
)
async def delete_file(
    conversation_id: UUID,
    file_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    storage: Annotated[Storage, Depends(get_storage_dependency)],
) -> Response:
    """Remove a file from this chat for good: the agent no longer sees it. The replies stay."""
    await files.remove(db, storage, files.Home(ctx.org_id, conversation_id), file_id)
    return Response(status_code=204)
