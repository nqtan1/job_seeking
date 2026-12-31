"""Everything the service reads from its environment (ADR 0078). Each model setting is
``provider:model``: ``google`` (Vertex, the default) or ``openai`` (any OpenAI-compatible server at
``openai_base_url``: Ollama, vLLM, a vendor)."""

import re
from functools import lru_cache
from typing import Literal, Self

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_MODEL = re.compile(r"(google|openai):.+")


class Settings(BaseSettings):
    # a refused setting is named, its value (a password, a token) is not printed
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    env: Literal["local", "dev", "staging", "prod"]
    database_url: str
    # Cloud SQL logs a service account in with its token instead of a password (ADR 0028)
    db_iam_auth: bool = False
    db_iam_user: str | None = None
    # the shared database is small (25 connections): keep instances x this low
    db_pool_size: int = 4

    # Who may call: the audience of their Google ID token and their e-mails (comma-separated).
    audience: str | None = None
    callers: str = ""
    # Off Google Cloud: the secret the callers send instead (ADR 0097).
    service_token: str | None = Field(None, repr=False)

    embed_model: str = "google:gemini-embedding-001"
    rerank_model: str = (
        "google:semantic-ranker-default@latest"  # "" = keep the fused order
    )
    extract_model: str = "google:gemini-3.5-flash-lite"

    google_cloud_project: str | None = None
    # Each Google model is served from different places; all three stay in the EU.
    google_location: str = "eu"
    google_embed_location: str = "europe-west9"
    google_rank_location: Literal["eu", "us", "global"] = "eu"

    openai_base_url: str | None = None
    openai_api_key: str = ""
    # The only servers a person's own model may live on, comma-separated origins
    # ("https://api.openai.com,http://ollama:11434"). Empty = none.
    model_origins: str = ""

    model_timeout_s: float = 45.0

    @property
    def origins(self) -> set[str]:
        return {
            o.strip().rstrip("/") for o in self.model_origins.split(",") if o.strip()
        }

    @model_validator(mode="after")
    def _check(self) -> Self:
        used = [self.embed_model, self.extract_model, self.rerank_model]
        for value in filter(None, used):
            if not _MODEL.fullmatch(value):
                raise ValueError(
                    "a model setting must be google:<model> or openai:<model>"
                )
        if not self.embed_model or not self.extract_model:
            raise ValueError("EMBED_MODEL and EXTRACT_MODEL are required")
        if any(m.startswith("openai:") for m in used) and not self.openai_base_url:
            raise ValueError("an openai:<model> needs OPENAI_BASE_URL")
        if self.service_token and len(self.service_token) < 32:
            raise ValueError("SERVICE_TOKEN must be at least 32 characters")
        if self.env != "local" and not (self.audience or self.service_token):
            raise ValueError("AUDIENCE or SERVICE_TOKEN is required outside ENV=local")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # filled from the environment
