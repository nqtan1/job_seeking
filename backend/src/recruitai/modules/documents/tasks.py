"""``documents:extract_pages`` (ADR 0058): read the pages of an uploaded paper. No AI call, so it
may run twice (a second run finds the pages by file hash). Worker only."""

import logging
from uuid import UUID

import procrastinate
from sqlalchemy.exc import SQLAlchemyError

from recruitai.core.storage import ObjectNotFound
from recruitai.core.tasks import mark_done, mark_failed
from recruitai.modules.documents import library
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
