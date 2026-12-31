"""Which model answers a call: the one its feature is given in ``config.yaml`` (plus the admin's
overrides), or the one the person picked for a chat or a work (ADR 0079). Every call goes through the
guardrail on its way in and out (ADR 0092). No FastAPI imports."""

from collections.abc import AsyncGenerator, Callable
from typing import Any, Literal

from recruitai.ai import guard
from recruitai.ai.gateway import BackendCapabilities, LLMGateway, provider_capabilities
from recruitai.config import AgentLLM, ChatModel, Provider, Settings
from recruitai.core.errors import ValidationFailed


class RoutingGateway:
    """Sends each call to the provider config.yaml assigns to its agent (``feature``). A real
    gateway is built on the first call that needs it, so a route that only sometimes needs a
    model (``POST /jobs``) doesn't fail on a missing key or bad URL for requests that never
    call one."""

    def __init__(
        self, settings: Settings, build: Callable[[Settings, Provider], LLMGateway]
    ) -> None:
        self._settings = settings
        self._build = build
        self._gateways: dict[Provider, LLMGateway] = {}

    def with_model(
        self, feature: str, choice: ChatModel | AgentLLM
    ) -> "RoutingGateway":
        agent = AgentLLM(provider=choice.provider, model=choice.model)
        agents = {**self._settings.agents, feature.split("@")[0]: agent}
        return RoutingGateway(
            self._settings.model_copy(update={"agents": agents}), self._build
        )

    def _for(self, feature: str) -> LLMGateway:
        return self._of(self._settings.provider_for(feature))

    def _of(self, provider: Provider) -> LLMGateway:
        if provider not in self._gateways:
            self._gateways[provider] = self._build(self._settings, provider)
        return self._gateways[provider]

    def capabilities(self, feature: str | None = None) -> BackendCapabilities:
        if feature is None:
            raise ValueError(
                "capabilities needs the agent's feature to pick a provider"
            )
        # Provider-level facts: answered without building a client (a missing key or URL
        # must not fail a route that never calls a model).
        return provider_capabilities(
            self._settings, self._settings.provider_for(feature)
        )

    def converse(self, **kwargs: Any) -> AsyncGenerator[Any]:
        return guard.converse(self._for(kwargs["feature"]).converse, kwargs)

    async def ground(self, **kwargs: Any) -> Any:
        return await guard.ground(self._for(kwargs["feature"]).ground, kwargs)

    def model_name(
        self, model: Literal["fast", "smart"] = "fast", feature: str | None = None
    ) -> str:
        if feature is None:
            raise ValueError("model_name needs the agent's feature to pick a provider")
        return self._for(feature).model_name(model, feature)

    async def generate(self, **kwargs: Any) -> Any:
        return await guard.generate(self._for(kwargs["feature"]).generate, kwargs)

    def stream(self, **kwargs: Any) -> AsyncGenerator[str]:
        return guard.stream(self._for(kwargs["feature"]).stream, kwargs)

    async def embed(
        self, texts: list[str], *, feature: str, model: str | None = None
    ) -> list[list[float]]:
        """The vendor of the index's own model, whatever the feature's: one model per index."""
        maker = self._settings.provider_of_embeddings(
            model or self._settings.embed_model
        )
        return await self._of(maker).embed(
            guard.texts(texts, feature), feature=feature, model=model
        )


def check_choice(settings: Settings, model: str | None) -> None:
    """Refuse a model that is not offered (a page left open while the list changed)."""
    if model and model not in {m.model for m in settings.chat_models}:
        raise ValidationFailed(
            "This model is no longer offered: choose another one.",
            code="model_unavailable",
        )


def with_model(
    llm: LLMGateway, settings: Settings, feature: str, model: str | None
) -> LLMGateway:
    """``llm`` with ``feature`` answered by the picked model; every other feature keeps its own.
    No pick, or one no longer offered (a session begun before the list changed): unchanged."""
    choice = next((m for m in settings.chat_models if m.model == model), None)
    if choice is None or not isinstance(llm, RoutingGateway):
        return llm
    return llm.with_model(feature, choice)
