"""``documents:extract_pages`` (ADR 0058): read the pages of an uploaded paper. No AI call, so it
may run twice (a second run finds the pages by file hash). ``documents:index_document``: its
knowledge index, safe to run twice. ``documents:rag_sync``: the GraphRAG service (ADR 0078). Worker
only."""

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

import procrastinate
from sqlalchemy.exc import SQLAlchemyError

from recruitai.core.errors import AppError
from recruitai.core.storage import ObjectNotFound
from recruitai.core.tasks import mark_done, mark_failed
from recruitai.modules.documents import knowledge, library, rag
from recruitai.modules.documents.pages import ExtractFailed

logger = logging.getLogger(__name__)

blueprint = procrastinate.Blueprint()


@blueprint.task(name="extract_pages")
async def extract_pages(task_run_id: str, org_id: str, document_id: str) -> None:
    from recruitai.worker import (  # the worker owns the resources
        session_factory,
        storage,
    )

    async with session_factory() as session:
        try:
            await library.extract_pages(
                session, storage, org_id=UUID(org_id), document_id=UUID(document_id)
            )
        except (
            ExtractFailed,
            ObjectNotFound,
            SQLAlchemyError,
            OSError,
            ValueError,
        ) as exc:
            # the failures we expect end the task with a fixed code; a real bug is not hidden
            await session.rollback()
            logger.error(
                "extract_pages failed",
                extra={"error_type": type(exc).__name__, "task_run_id": task_run_id},
            )
            await mark_failed(session, UUID(task_run_id), error_code="extract_failed")
            return
        await mark_done(session, UUID(task_run_id), result_ref=document_id)


@blueprint.task(name="index_document")
async def index_document(task_run_id: str, org_id: str, document_id: str) -> None:
    """Embed a paper's chunks for ``knowledge_search`` (paid, so never retried by itself: a
    paper whose run failed is queued again after the org's next success, or by the
    person). The uploader's AI quota pays; no uploader, no index."""
    from recruitai.ai.dependencies import build_llm_gateway
    from recruitai.ai.overrides import effective_settings
    from recruitai.config import get_settings
    from recruitai.worker import session_factory  # the worker owns the resources

    org, doc = UUID(org_id), UUID(document_id)
    async with session_factory() as session:
        user = await knowledge.uploader(session, org_id=org, document_id=doc)
        if user is None:
            await mark_done(session, UUID(task_run_id), result_ref=document_id)
            return
        try:
            llm = build_llm_gateway(
                await effective_settings(get_settings(), session),
                session,
                org_id=org,
                user_id=user,
            )
            await knowledge.index_document(session, llm, org_id=org, document_id=doc)
        except (AppError, SQLAlchemyError) as exc:
            await session.rollback()
            logger.error(
                "index_document failed",
                extra={"error_type": type(exc).__name__, "task_run_id": task_run_id},
            )
            code = exc.code if isinstance(exc, AppError) else "index_failed"
            await mark_failed(session, UUID(task_run_id), error_code=code)
            return
        await mark_done(session, UUID(task_run_id), result_ref=document_id)


@blueprint.task(name="rag_sync")
async def rag_sync(task_run_id: str, org_id: str, tries: int = 0) -> None:
    """One slice of work, then the next job: a long paper never holds the worker. A failure is tried
    again an hour later (what was paid for is kept, so nothing is paid twice), 24 times at most."""
    from recruitai.worker import session_factory  # the worker owns the resources

    org, run = UUID(org_id), UUID(task_run_id)
    async with session_factory() as session:
        try:
            after = await rag.sync(session, org_id=org, tries=tries)
        except (AppError, SQLAlchemyError) as exc:
            await session.rollback()
            logger.error(
                "rag_sync failed",
                extra={"error_type": type(exc).__name__, "task_run_id": task_run_id},
            )
            if tries < rag.MAX_TRIES:
                later = datetime.now(UTC) + timedelta(hours=1)
                await rag.queue_sync(session, org_id=org, at=later, tries=tries + 1)
            code = exc.code if isinstance(exc, AppError) else "index_failed"
            await mark_failed(session, run, error_code=code)
            return
        if after != "done":
            at = rag.tomorrow() if after == "tomorrow" else None
            await rag.queue_sync(session, org_id=org, at=at)
        await mark_done(session, run)
