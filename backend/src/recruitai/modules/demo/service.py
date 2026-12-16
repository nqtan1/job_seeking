"""The public free try (ADR 0047): one run of the ready-made red-flag checker for a visitor, billed
to a seeded system tenant (migration 0051) so the demo cap and the global AI cap both count it.
Only ``ai_calls`` metadata is stored; nothing about the visitor or the text."""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import LLMGateway
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.step_events import OnEvent
from recruitai.modules.agents.helpers import service as helpers

ORG_ID = UUID("00000000-0000-0000-0000-00000000d3e0")
USER_ID = UUID("00000000-0000-0000-0000-00000000d3e1")
MAX_CALLS = 3  # plan + one web search + answer: a retry on bad output must not add more


class _Budget:
    """At most ``MAX_CALLS`` model calls for one try, whatever the runner retries."""

    def __init__(self, llm: LLMGateway) -> None:
        self._llm = llm
        self._left = MAX_CALLS

    def _spend(self) -> None:
        if self._left <= 0:
            raise UpstreamUnavailable(code="ai_unavailable")
        self._left -= 1

    def capabilities(self, feature: str | None = None) -> Any:
        return self._llm.capabilities(feature)

    def model_name(self, model: Any = "fast", feature: str | None = None) -> str:
        return self._llm.model_name(model, feature)

    async def generate(self, **kwargs: Any) -> Any:
        self._spend()
        return await self._llm.generate(**kwargs)

    async def ground(self, **kwargs: Any) -> Any:
        self._spend()
        return await self._llm.ground(**kwargs)

    def converse(self, **kwargs: Any) -> Any:
        raise NotImplementedError  # the try never chats

    def stream(self, **kwargs: Any) -> Any:
        raise NotImplementedError

    async def embed(self, *args: Any, **kwargs: Any) -> Any:
        raise NotImplementedError  # the try has no library


async def run(
    db: AsyncSession, llm: LLMGateway, *, text: str, on_event: OnEvent
) -> dict[str, Any]:
    return await helpers.run_demo(
        db, _Budget(llm), org_id=ORG_ID, user_id=USER_ID, text=text, on_event=on_event
    )
