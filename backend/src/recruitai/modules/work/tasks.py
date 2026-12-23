"""``work:session_step``: one step of an agent session, then it queues the next itself (worker
only). A model call is never retried here: a failed step ends the session with a fixed code."""

import logging
from uuid import UUID

import procrastinate

from recruitai.core.tasks import mark_done, mark_failed
from recruitai.modules.work import delegate, loop, review, service

logger = logging.getLogger(__name__)

blueprint = procrastinate.Blueprint()


@blueprint.task(name="session_step")
async def session_step(task_run_id: str, org_id: str, session_id: str) -> None:
    from recruitai.ai.dependencies import build_llm_gateway
    from recruitai.ai.overrides import effective_settings
    from recruitai.config import get_settings
    from recruitai.worker import session_factory, storage

    org, sid, task_id = UUID(org_id), UUID(session_id), UUID(task_run_id)
    async with session_factory() as db:
        finished = False
        try:
            user_id = await service.session_user(db, org_id=org, session_id=sid)
            if user_id is not None:  # else deleted meanwhile
                llm = build_llm_gateway(
                    await effective_settings(get_settings(), db),
                    db,
                    org_id=org,
                    user_id=user_id,
                )
                await loop.step(db, llm, org_id=org, session_id=sid, storage=storage)
            finished = True
        finally:
            if (
                not finished
            ):  # a bug or a lost database: end the session, let the error surface
                logger.error("session step failed", extra={"task_run_id": task_run_id})
                await review.fail(db, org_id=org, session_id=sid, code="session_failed")
                await mark_failed(db, task_id, error_code="session_failed")
        await mark_done(db, task_id, result_ref=session_id)


@blueprint.task(name="review_step")
async def review_step(task_run_id: str, org_id: str, session_id: str) -> None:
    """A reviewer agent decides the session's waiting step; any failure leaves it to the person."""
    from recruitai.ai.dependencies import build_llm_gateway
    from recruitai.ai.overrides import effective_settings
    from recruitai.config import get_settings
    from recruitai.worker import session_factory

    org, sid, task_id = UUID(org_id), UUID(session_id), UUID(task_run_id)
    async with session_factory() as db:
        finished = False
        try:
            user_id = await service.session_user(db, org_id=org, session_id=sid)
            if user_id is not None:
                llm = build_llm_gateway(
                    await effective_settings(get_settings(), db),
                    db,
                    org_id=org,
                    user_id=user_id,
                )
                await delegate.decide(db, llm, org_id=org, session_id=sid)
            finished = True
        finally:
            if (
                not finished
            ):  # a wait nobody is told about would hang: the person is asked
                logger.error("review step failed", extra={"task_run_id": task_run_id})
                await delegate.hand_over(db, org_id=org, session_id=sid)
                await mark_failed(db, task_id, error_code="review_failed")
        await mark_done(db, task_id)
