"""Does the version just deployed really work? ``python -m recruitai.smoke``, run by CD as its own job
(``recruitai-smoke``, infra/run.tf) with the worker's account. ``/health`` says only that a process
started; this goes through what a mocked test cannot: the real database, a job taken by the running
worker, and the real models through our own gateway. A few very small AI calls, billed to the demo tenant.
Prints one line a check, never content; exit code 1 when one failed."""

import asyncio
import sys
import time
from collections.abc import Awaitable, Callable

from procrastinate.jobs import Status
from pydantic import BaseModel
from sqlalchemy import text

from recruitai.ai.dependencies import build_llm_gateway
from recruitai.ai.gateway import (
    LLMGateway,
    QuotaExceeded,
    TextPart,
    ToolCalls,
    ToolSpec,
    UserTurn,
)
from recruitai.ai.overrides import effective_settings
from recruitai.config import Settings, get_settings
from recruitai.core.db import close_db, init_db, new_session
from recruitai.core.logging import configure_logging
from recruitai.core.tasks import PING, build_app
from recruitai.modules.demo.service import ORG_ID, USER_ID
from recruitai.modules.documents.knowledge import FEATURE as EMBED

WORKER_WAIT_S = 120.0  # it may still be finishing a letter
Check = Callable[[], Awaitable[None]]


class Answer(BaseModel):
    word: str


async def database() -> None:
    async with new_session() as db:
        await db.execute(text("SELECT 1 FROM organizations LIMIT 1"))


async def worker(settings: Settings, *, wait_s: float = WORKER_WAIT_S) -> None:
    app = build_app(settings)
    async with app.open_async():
        job = await app.configure_task(PING, priority=100).defer_async()
        end = time.monotonic() + wait_s
        while time.monotonic() < end:
            status = await app.job_manager.get_job_status_async(job)
            if status == Status.SUCCEEDED:
                return
            if status not in (Status.TODO, Status.DOING):
                raise RuntimeError(f"job ended as {status.value}")
            await asyncio.sleep(1)
        await app.job_manager.cancel_job_by_id_async(job)
    raise TimeoutError("no worker took the job")


def features(settings: Settings) -> list[str]:
    """One feature for each model that answers in text, so every model name is tried once."""
    by_model = {
        agent.model: name
        for name, agent in settings.agents.items()
        if agent.model and not name.startswith("voice_")
    }
    return sorted(by_model.values())


async def generate(llm: LLMGateway, feature: str) -> None:
    await llm.generate(
        schema=Answer, system="Answer in one word.", parts=[TextPart("Say ok.")],
        feature=f"{feature}@smoke",
    )  # fmt: skip


async def tool_call(llm: LLMGateway) -> None:
    tool = ToolSpec(
        name="lookup",
        description="Looks a word up.",
        parameters={
            "type": "object",
            "properties": {"word": {"type": "string"}},
            "required": ["word"],
        },
    )
    events = [
        event
        async for event in llm.converse(
            system="Use the tool.", turns=[UserTurn("Look up: ok")], tools=[tool],
            feature="coach@smoke", must_call=True,
        )
    ]  # fmt: skip
    if not any(isinstance(e, ToolCalls) for e in events):
        raise RuntimeError("the model called no tool")


async def embed(llm: LLMGateway) -> None:
    await llm.embed(["ok"], feature=EMBED)


async def run(checks: dict[str, Check]) -> bool:
    good = True
    for name, check in checks.items():
        started = time.monotonic()
        try:
            await check()
            said = "ok"
        except (
            QuotaExceeded
        ):  # the demo used today's calls up: says nothing about the deploy
            said = "skipped (daily AI limit)"
        except Exception as exc:  # noqa: BLE001 - every check is tried, whatever the first one did
            good = False
            said = f"FAILED {type(exc).__name__} {getattr(exc, 'code', '')}".strip()
        print(f"{name}: {said} ({time.monotonic() - started:.1f} s)", flush=True)
    return good


async def main() -> bool:
    settings = get_settings()
    configure_logging(settings.log_level)
    init_db(settings)
    try:
        if not await run({"database": database}):
            return False
        async with new_session() as db:
            effective = await effective_settings(settings, db)
            llm = build_llm_gateway(effective, db, org_id=ORG_ID, user_id=USER_ID)
            checks: dict[str, Check] = {"worker": lambda: worker(settings)}
            for feature in features(effective):
                checks[f"model {effective.agent_model(feature, '')}"] = (
                    lambda f=feature: generate(llm, f)  # type: ignore[misc]
                )
            checks["model calls a tool"] = lambda: tool_call(llm)
            if settings.has_provider(settings.embed_provider):
                checks["embeddings"] = lambda: embed(llm)
            return await run(checks)
    finally:
        await close_db()


if __name__ == "__main__":
    sys.exit(0 if asyncio.run(main()) else 1)
