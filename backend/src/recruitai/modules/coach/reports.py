"""The report of a planned flow's finished run (ADR 0090): ``coach:plan_report``, queued by the engine.
One model call writes it short (the code takes an extract when that fails) and it lands in the inbox
once. It carries outsiders' text: a later turn that reads it treats it so (``service``)."""

import logging
from uuid import UUID

import procrastinate
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway, TextPart
from recruitai.ai.prompts.chief import REPORT_FEATURE, REPORT_SYSTEM
from recruitai.ai.text import compact_json, fence, without_addresses
from recruitai.core import inbox
from recruitai.core.db import bind_org
from recruitai.core.errors import AppError, NotFound
from recruitai.core.language import Language
from recruitai.core.tasks import TaskRun, mark_done, mark_failed
from recruitai.core.tools import visible
from recruitai.modules.agents.flows import plans
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.agents.flows import service as flows
from recruitai.modules.identity import service as identity

logger = logging.getLogger(__name__)

blueprint = procrastinate.Blueprint()

REPORT_CHARS = 700
RESULT_CHARS = 8_000
_LANGUAGE: dict[Language, str] = {"en": "English", "fr": "French", "vi": "Vietnamese"}


class Report(BaseModel):
    text: str


def _clean(text: str) -> str:
    """No address a model (or a page) wrote reaches the person as a link."""
    return without_addresses(visible(text)).strip()[:REPORT_CHARS]


def _plain(value: object) -> str:
    if isinstance(value, list):
        return "\n".join(_plain(v) for v in value)
    if isinstance(value, dict):
        return " · ".join(str(v)[:80] for v in value.values() if v)
    return str(value)


async def _written(
    llm: LLMGateway, language: Language, goal: str, result: dict[str, object]
) -> str:
    """The model's report, else the result's own text. A paid call, never tried again."""
    data = fence(compact_json(result)[:RESULT_CHARS])
    message = f"<goal>\n{fence(goal)}\n</goal>\n<result>\n{data}\n</result>"
    try:
        out = await llm.generate(
            schema=Report,
            system=REPORT_SYSTEM.format(language=_LANGUAGE[language]),
            parts=[TextPart(message)],
            feature=REPORT_FEATURE,
        )
        if text := _clean(out.text):
            return text
    except AppError as exc:  # quota, provider down, unreadable answer
        logger.warning("plan report not written", extra={"code": exc.code})
    return _clean("\n".join(_plain(v) for v in result.values() if v))


async def post(
    db: AsyncSession,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    run_id: UUID,
    task_run_id: UUID,
) -> None:
    """Write and post one run's report. The task row is closed in the same commit as the inbox
    line, so a job delivered again posts nothing."""
    await bind_org(db, org_id)
    status = await db.scalar(
        select(TaskRun.status).where(
            TaskRun.id == task_run_id, TaskRun.org_id == org_id
        )
    )
    if status != "queued":
        return
    try:
        run = await flow_runs.get_run(db, org_id=org_id, run_id=run_id)
        flow = await flows.get_flow(db, org_id=org_id, flow_id=run.flow_id)
    except NotFound:  # deleted since
        await mark_done(db, task_run_id)
        return
    name, result = flow.name, dict(run.result or {})
    if started := await flow_runs.started_results(db, org_id=org_id, run_id=run_id):
        result["runs"] = started
    goal = await plans.goal_of(db, org_id=org_id, flow_id=flow.id)
    language = await identity.user_language(db, user_id)
    await db.commit()  # nothing held open across the model call
    text = await _written(llm, language, goal, result)
    await inbox.post(
        db,
        org_id=org_id,
        user_id=user_id,
        kind="report",
        params={"name": name},
        link=f"/automations/runs/{run_id}",
        lines=text.split("\n"),
    )
    await mark_done(db, task_run_id)


@blueprint.task(name="plan_report")
async def plan_report(task_run_id: str, org_id: str, user_id: str, run_id: str) -> None:
    from recruitai.ai.dependencies import build_llm_gateway
    from recruitai.ai.overrides import effective_settings
    from recruitai.config import get_settings
    from recruitai.worker import session_factory

    async with session_factory() as session:
        try:
            llm = build_llm_gateway(
                await effective_settings(get_settings(), session),
                session,
                org_id=UUID(org_id),
                user_id=UUID(user_id),
            )
            await post(
                session,
                llm,
                org_id=UUID(org_id),
                user_id=UUID(user_id),
                run_id=UUID(run_id),
                task_run_id=UUID(task_run_id),
            )
        except Exception as exc:  # noqa: BLE001  (a safe code, never exception text)
            logger.error("plan report failed", extra={"error_type": type(exc).__name__})
            await session.rollback()
            await mark_failed(session, UUID(task_run_id), error_code="report_failed")
