"""``diary:write``: collect the facts and tell the story of one page. No automatic retry (the model
call is paid); a failure leaves the page ``failed`` with a fixed code."""

import logging
from uuid import UUID

import procrastinate

from recruitai.core.db import bind_org
from recruitai.core.errors import AppError
from recruitai.core.tasks import mark_done, mark_failed
from recruitai.modules.diary import service

logger = logging.getLogger(__name__)

blueprint = procrastinate.Blueprint()


@blueprint.task(name="write")
async def write(
    task_run_id: str, org_id: str, user_id: str, page_id: str, automatic: bool = False
) -> None:
    from recruitai.ai.dependencies import build_llm_gateway
    from recruitai.ai.overrides import effective_settings
    from recruitai.config import get_settings
    from recruitai.worker import session_factory  # the worker owns the resources

    run, org, user, page = (
        UUID(task_run_id),
        UUID(org_id),
        UUID(user_id),
        UUID(page_id),
    )
    async with session_factory() as session:
        try:
            await bind_org(session, org)
            llm = build_llm_gateway(
                await effective_settings(get_settings(), session),
                session,
                org_id=org,
                user_id=user,
            )
            code = await service.write_page(
                session,
                llm,
                org_id=org,
                user_id=user,
                page_id=page,
                task_run_id=run,
                automatic=automatic,
            )
        except Exception as exc:  # noqa: BLE001  (anything becomes a safe code below)
            await session.rollback()
            code = exc.code if isinstance(exc, AppError) else "diary_failed"
            # The type only: a message could contain the person's titles.
            logger.error(
                "diary failed",
                extra={"error_type": type(exc).__name__, "task_run_id": task_run_id},
            )
            await service.fail_page(
                session, org_id=org, page_id=page, task_run_id=run, code=code
            )
        if code is None:
            await mark_done(session, run, result_ref=page_id)
        else:
            await mark_failed(session, run, error_code=code)
