"""HTTP only: parse the request, call the service, map the result to a response schema."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.dependencies import get_llm_gateway
from recruitai.ai.gateway import LLMGateway
from recruitai.core.app_check import verify_app_check
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    Unauthorized,
    UpstreamUnavailable,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import limit_ai
from recruitai.core.storage import Storage, get_storage_dependency
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.modules.jobs import service
from recruitai.modules.jobs.models import JobPosting
from recruitai.modules.jobs.providers.base import JobProvider
from recruitai.modules.jobs.providers.factory import provider_for
from recruitai.modules.jobs.schemas import (
    FileJobIn,
    JobIn,
    JobOut,
    JobPatch,
    JobPosition,
    JobSource,
    ManualJobIn,
    QueryIn,
    QueryOut,
    UnifiedJobSearchResponse,
)

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])


async def get_job_provider(
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> JobProvider:
    return await provider_for(db, ctx.org_id)


def _out(job: JobPosting) -> JobOut:
    source: JobSource = job.source  # type: ignore[assignment]  # the DB CHECK enforces the three values
    return JobOut(
        id=job.id,
        source=source,
        external_id=job.external_id,
        data=JobPosition.model_validate(job.data),
        schema_version=job.schema_version,
        created_at=job.created_at,
    )


# 201 = created; 200 = the same input was added before, nothing was analysed (ADR 0025).
_ALREADY_ADDED = "Already added: the existing job is returned, no analysis was made."


@router.post(
    "",
    status_code=201,
    response_model=JobOut,
    # App Check: manual and file jobs cost an LLM call (core/app_check.py).
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses={
        200: {"model": JobOut, "description": _ALREADY_ADDED},
        **problem_responses(
            Unauthorized, NotFound, ValidationFailed, UpstreamUnavailable
        ),
    },
)
async def add_job(
    body: JobIn,
    response: Response,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    llm: Annotated[LLMGateway, Depends(get_llm_gateway)],
    provider: Annotated[JobProvider, Depends(get_job_provider)],
) -> JobOut:
    if isinstance(body, ManualJobIn):
        added = await service.add_manual(db, llm, org_id=ctx.org_id, text=body.text)
        if added.already_added:
            response.status_code = 200
        return _out(added.jobs[0])
    job = await service.save_search_result(
        db, provider, org_id=ctx.org_id, external_id=body.external_id
    )
    return _out(job)


@router.post(
    "/from-file",
    status_code=201,
    response_model=list[JobOut],
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses={
        200: {"model": list[JobOut], "description": _ALREADY_ADDED},
        **problem_responses(
            Unauthorized, NotFound, ValidationFailed, UpstreamUnavailable
        ),
    },
)
async def add_jobs_from_file(
    body: FileJobIn,
    response: Response,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    storage: Annotated[Storage, Depends(get_storage_dependency)],
    llm: Annotated[LLMGateway, Depends(get_llm_gateway)],
) -> list[JobOut]:
    """Job description files (one or several) are read together; each offer becomes a job."""
    added = await service.add_from_file(
        db, storage, llm, org_id=ctx.org_id, document_ids=body.document_ids
    )
    if added.already_added:
        response.status_code = 200
    return [_out(j) for j in added.jobs]


@router.post(
    "/query",
    response_model=QueryOut,
    dependencies=[Depends(verify_app_check), Depends(limit_ai)],
    responses=problem_responses(Unauthorized, ValidationFailed, UpstreamUnavailable),
)
async def parse_query(
    body: QueryIn,
    ctx: Annotated[OrgContext, Depends(get_org_context)],  # authenticated users only
    llm: Annotated[LLMGateway, Depends(get_llm_gateway)],
) -> QueryOut:
    """A sentence -> filters to review and edit; nothing is searched or saved here."""
    return await service.parse_query(llm, text=body.text)


@router.get(
    "/search",
    response_model=UnifiedJobSearchResponse,
    responses=problem_responses(Unauthorized, ValidationFailed, UpstreamUnavailable),
)
async def search_jobs(
    ctx: Annotated[OrgContext, Depends(get_org_context)],  # authenticated users only
    db: Annotated[AsyncSession, Depends(get_db)],
    provider: Annotated[JobProvider, Depends(get_job_provider)],
    query: Annotated[str | None, Query(max_length=200)] = None,
    department: Annotated[str | None, Query(max_length=100)] = None,
    contract_type: Annotated[str | None, Query(max_length=50)] = None,
    page: Annotated[int, Query(ge=1, le=100)] = 1,
    limit: Annotated[int, Query(ge=1, le=50)] = 25,
) -> UnifiedJobSearchResponse:
    return await service.search(
        db,
        provider,
        query=query,
        department=department,
        contract_type=contract_type,
        page=page,
        limit=limit,
    )


@router.get("", response_model=list[JobOut], responses=problem_responses(Unauthorized))
async def list_jobs(
    response: Response,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    q: Annotated[str | None, Query(max_length=100)] = None,
) -> list[JobOut]:
    """Newest first. ``q`` filters on title or company; the header ``X-Total-Count`` is the
    number of matches over all pages."""
    jobs = await service.list_jobs(
        db, org_id=ctx.org_id, limit=limit, offset=offset, q=q
    )
    response.headers["X-Total-Count"] = str(
        await service.count_matching(db, org_id=ctx.org_id, q=q)
    )
    return [_out(j) for j in jobs]


@router.get(
    "/{job_id}",
    response_model=JobOut,
    responses=problem_responses(Unauthorized, NotFound),
)
async def read_job(
    job_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> JobOut:
    return _out(await service.get_job(db, org_id=ctx.org_id, job_id=job_id))


@router.patch(
    "/{job_id}",
    response_model=JobOut,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
)
async def patch_job(
    job_id: UUID,
    body: JobPatch,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> JobOut:
    """Enter by hand what the model could not extract (company, address, location)."""
    return _out(
        await service.patch_job(db, org_id=ctx.org_id, job_id=job_id, patch=body)
    )


@router.delete(
    "/{job_id}",
    status_code=204,
    responses=problem_responses(Unauthorized, NotFound),
)
async def delete_job(
    job_id: UUID,
    ctx: Annotated[OrgContext, Depends(get_org_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Remove a job and its fit reports. Letters and tracked applications stay (they keep what
    they need); the radar will not bring the offer back."""
    await service.get_job(db, org_id=ctx.org_id, job_id=job_id)  # 404 if not the org's
    await service.delete_job(db, org_id=ctx.org_id, job_id=job_id)
    return Response(status_code=204)
