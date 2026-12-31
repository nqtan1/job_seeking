import base64
import os
import re
from functools import lru_cache
from typing import Literal, Self

from pydantic import AliasChoices, BaseModel, Field, field_validator, model_validator
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
    YamlConfigSettingsSource,
)

# ``qwen`` = any other OpenAI-compatible server (vLLM, Ollama, Scaleway, Mistral...), ADR 0015.
Provider = Literal["gemini", "anthropic", "openai", "qwen"]


# Every agent config.yaml must route (the prompt id before "@").
AGENTS = (
    "cv_extract",
    "job_extract",
    "job_query",
    "interview_prep",
    "fit",
    "cv_review",
    "diary",
    "letter",
    "letter_assist",
    "coach",
    "helper",
    "helper_smart",
    "session",
    "summarise",
    "flow_web_search",
    "flow_draft",
    "chief",
    "voice_listen",
    "voice_speak",
    "talk",
)


class AgentLLM(BaseModel):
    """One agent's entry in config.yaml. ``model`` left out = the provider's default."""

    provider: Provider
    model: str | None = None
    # how hard it thinks before it answers; left out = ``ai_thinking_level``
    effort: Literal["low", "medium", "high"] | None = None


class ProviderModels(BaseModel):
    """A vendor's model for each job (ADR 0097). A job left out = this vendor does not do it."""

    fast: str
    smart: str
    listen: str | None = None
    speak: str | None = None
    embed: str | None = None


class ChatModel(BaseModel):
    """A model a person may pick for a chat or a work (ADR 0079). Only ones checked to answer where
    the app runs; a new one is one line in config.yaml (and its ``token_weights``)."""

    provider: Provider
    model: str
    name: str  # what the person reads
    kind: Literal["fast", "careful"]


class TokenWeights(BaseModel):
    """What one token of a model counts for against the token limits (ADR 0068). 1 = a token;
    put prices or ratios here to make an expensive model weigh more."""

    input: float = Field(default=1.0, ge=0)
    output: float = Field(default=1.0, ge=0)
    cached_input: float | None = Field(default=None, ge=0)  # None = like input


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        hide_input_in_errors=True,  # a refused setting may be a key or the database's address
        # ENV_FILE overrides the path ("" disables it: the e2e stack must behave as CI, which has no .env).
        env_file=os.environ.get("ENV_FILE", ".env") or None,
        extra="ignore",
    )

    # Precedence: real env vars > .env (secrets) > config.yaml (non-secret settings) > defaults.
    # CONFIG_FILE overrides the path ("" disables it; tests do that).
    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        yaml_file = os.environ.get("CONFIG_FILE", "config.yaml")
        return (
            init_settings,
            env_settings,
            dotenv_settings,
            YamlConfigSettingsSource(settings_cls, yaml_file=yaml_file or None),
            file_secret_settings,
        )

    env: Literal["local", "dev", "staging", "prod"]
    firebase_auth_emulator_host: str | None = None
    firebase_project_id: str

    # Postgres. Both the API and the worker connect directly (no transaction-mode
    # pooler): Procrastinate needs LISTEN/NOTIFY. Connection budget per process is
    # db_pool_size + db_max_overflow, so total = instances * that; keep it under the
    # server's max_connections.
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    # Sentry error tracking (core/observability.py, ADR 0040). Empty DSN = off (dev, tests, CI).
    # RELEASE is the deployed git sha, set by CD next to the image tag.
    sentry_dsn: str = ""
    release: str = ""
    # Agent tools service (ADR 0043). Caller side: the server's MCP endpoint; None = run the tools
    # in-process (local, tests). Server side: the audience its Google ID tokens must carry and the
    # service accounts allowed to call it (comma-separated); the server refuses to start outside
    # ENV=local without an audience.
    tools_url: str | None = None
    tools_audience: str | None = None
    tools_callers: str = ""
    # Outside Google Cloud there are no ID tokens: one long random text shared by our own services
    # (api, worker, tools, rag) takes their place (ADR 0097).
    service_token: str | None = Field(None, repr=False)

    # GraphRAG service over the library (ADR 0078): its base URL (None = off). ``rag_search`` off:
    # the index is built, agents still read the old one (ADR 0058), so the two can be compared.
    rag_url: str | None = None
    rag_search: bool = False
    # OpenAI-compatible base URLs a person may choose for their own model; the service must allow
    # the same origins (its MODEL_ORIGINS). Empty = the choice is not offered.
    rag_model_servers: list[str] = []

    database_url: str
    # Cloud SQL IAM database authentication (ADR 0028): the runtime service account's short-lived
    # token replaces the password. ``db_iam_user`` overrides the URL's user (one URL secret is
    # shared by the API, the worker and the migrate job; each connects as its own identity).
    db_iam_auth: bool = False
    db_iam_user: str | None = None
    db_pool_size: int = 5
    db_max_overflow: int = 5
    db_pool_timeout_s: int = 30
    db_pool_recycle_s: int = 1800
    db_statement_timeout_ms: int = 30_000
    db_idle_in_transaction_timeout_ms: int = 60_000

    # Storage (core/storage.py). A container can be killed at any time, so a deployed app writes to a
    # bucket (``gcs``, or ``s3``: AWS, Cloudflare R2, Scaleway, MinIO...), or to ``local`` only when the
    # operator says the folder is a volume that outlives the container (one server, ADR 0097).
    storage_backend: Literal["local", "gcs", "s3"] = "local"
    local_storage_root: str = "./.data"
    local_storage_persistent: bool = False
    gcs_bucket: str | None = None
    s3_bucket: str | None = None
    s3_endpoint_url: str | None = None  # None = AWS
    s3_region: str | None = None
    s3_access_key_id: str | None = None  # None = the SDK's own login (an AWS role)
    s3_secret_access_key: str | None = Field(None, repr=False)

    # People's secrets (core/secrets.py, ADR 0056). ``local``: a key file, dev and tests only;
    # ``kms``: the Cloud KMS key named in ``secrets_kms_key`` (set explicitly, never by default);
    # ``env``: the key itself in ``secrets_key``, 32 bytes in base64 (any host, ADR 0097). Lost key =
    # lost secrets: people connect their accounts again.
    secrets_backend: Literal["local", "kms", "env"] = "local"
    secrets_key: str | None = Field(None, repr=False)
    secrets_key_file: str = "./.data/secrets.key"
    secrets_kms_key: str | None = (
        None  # projects/../locations/../keyRings/../cryptoKeys/..
    )

    # AI (ai/gateway.py, ai/gemini.py, ai/qwen.py). Which provider and model each agent
    # uses comes from config.yaml (`agents:`); URLs and keys come from .env. Gemini's auth mode is
    # detected from the env (see ``gemini_auth``).
    # AI_PROVIDER moves every agent to another vendor at once, each to that vendor's model for the same
    # job (``provider_models``, ADR 0097). None = config.yaml as written.
    ai_provider: Provider | None = None
    provider_models: dict[Provider, ProviderModels] = {}
    anthropic_api_key: str | None = Field(None, repr=False)
    anthropic_base_url: str | None = None
    openai_api_key: str | None = Field(None, repr=False)
    openai_base_url: str | None = (
        None  # e.g. https://eu.api.openai.com/v1 for an EU project
    )
    # A Gemini API key in prod instead of Vertex. Google may train on what a free key sends, so this
    # says "the key's project is billed"; without it prod stays on Vertex.
    gemini_paid_key: bool = False
    google_genai_use_vertexai: bool = False
    gemini_api_key: str | None = None
    google_cloud_project: str | None = None
    google_cloud_location: str | None = None
    gemini_flash_lite: str = "gemini-3.5-flash-lite"
    gemini_flash: str = "gemini-3.8-flash"
    # The library's knowledge index (ADR 0058): a change re-indexes beside the old index, then switches.
    embed_model: str = "gemini-embedding-001"
    # Not served from the "eu" multi-region (Vertex answers 404, dev 2026-12-20), so it has its own EU location.
    embed_location: str = "europe-west9"
    ai_daily_quota_per_user: int = 50
    # Until the user verifies their e-mail (ai/usage.py ``effective_quota``).
    ai_daily_quota_unverified: int = Field(5, ge=0)
    # All users together, per UTC day. The real stop for account farming: many fresh accounts at
    # 50 calls each cannot spend more than this. Refused calls say "daily limit reached".
    ai_daily_quota_global: int = 5000
    # The same three limits in token units per UTC day (ADR 0068); either kind refuses.
    ai_daily_tokens_per_user: int = Field(500_000, ge=0)
    ai_daily_tokens_unverified: int = Field(60_000, ge=0)
    ai_daily_tokens_global: int = Field(5_000_000, ge=0)
    # Held against the limits while a call runs (its size is unknown until it ends).
    ai_call_reserve_tokens: int = Field(15_000, ge=0)
    # Per model name, plus ``default``. Empty = every token counts 1.
    token_weights: dict[str, TokenWeights] = {}
    # Verified e-mails with the higher limits below, not held by the platform caps. Grants nothing
    # else (not admin). Personal data: set by env only, e.g. AI_HIGH_LIMIT_EMAILS='["me@x.fr"]'.
    ai_high_limit_emails: list[str] = []
    ai_high_limit_calls: int = Field(500, ge=0)
    ai_high_limit_tokens: int = Field(5_000_000, ge=0)
    # Uploaded files (CV, job description, attachment) one org may add per 24 h (documents/service.py).
    documents_max_per_day: int = Field(50, ge=1)
    # Every authenticated request, per user and per minute and per instance: bounds a script that
    # hammers cheap routes (reads, writes) that have no limit of their own.
    api_rate_limit_per_min: int = 300
    # The public free try (ADR 0047): off = POST /demo/run answers 404 and the Landing replays a
    # recorded run. The cap is the worst-case AI calls per UTC day for all visitors together.
    demo_enabled: bool = False
    demo_daily_cap: int = Field(200, ge=0)
    ai_call_timeout_s: float = 30.0
    # How hard Gemini thinks before it answers in the chat and in agent sessions (its thinking is
    # billed as output and shown to the person as a summary).
    ai_thinking_level: Literal["low", "medium", "high"] = "medium"
    ai_max_retries: int = 3
    # config.yaml `agents:`; every name in AGENTS must be present.
    agents: dict[str, AgentLLM] = {}
    # config.yaml `chat_models:`; empty = no choice is offered, every feature keeps its own model.
    chat_models: list[ChatModel] = []
    qwen_base_url: str | None = None
    qwen_api_key: str | None = None
    qwen_model_name: str | None = None
    # Coach tool calling. On only when the vLLM server runs with
    # --enable-auto-tool-choice --tool-call-parser hermes.
    qwen_tools: bool = False
    # Optional vision model, used when a request carries an image. Falls back to the QWEN_* trio.
    qwen_vl_base_url: str | None = None
    # QWEN_VL_KEY is the name the owner's .env already uses.
    qwen_vl_api_key: str | None = Field(
        None, validation_alias=AliasChoices("qwen_vl_api_key", "qwen_vl_key")
    )
    qwen_vl_model_name: str | None = None

    # France Travail job search (modules/jobs/providers). Optional: search says "not configured" without them.
    france_travail_client_id: str | None = None
    france_travail_client_secret: str | None = None
    france_travail_api_url: str | None = None

    # Shopping tools (ADR 0085). A source without its key is skipped; a person may use their own key.
    serpapi_api_key: str | None = None
    accesstrade_access_key: str | None = None
    # searches a day on the server's SerpApi key, everyone together (8 = its free 250 a month)
    shopping_serpapi_daily: int = Field(8, ge=0)
    # who we say we are to Shopify's catalog; its documentation's example until we host our own
    shopify_agent_profile: str = "https://shopify.dev/ucp/agent-profiles/examples/2026-08-25/valid-with-capabilities.json"

    # The product name shown in e-mails and server-rendered copy (ADR 0053).
    app_name: str = "Assistant"

    # Transactional email (core/email.py). "fake" records instead of sending: the dev/test default.
    email_backend: Literal["fake", "brevo"] = "fake"
    brevo_api_key: str | None = None
    email_sender_address: str = "no-reply@recruitai.example"
    email_sender_name: str | None = None  # None = ``app_name``

    # The platform's Telegram bot (core/telegram.py, ADR 0036). Without both, Telegram is "not available".
    telegram_bot_token: str | None = None
    telegram_bot_username: str | None = None

    # People's own MCP servers (connections/mcp.py): only hosts listed here may be added (empty =
    # none); every call has this time limit and answer size limit.
    mcp_allowed_hosts: list[str] = []
    mcp_catalog_enabled: bool = (
        False  # the checked services of connections/catalog.py (ADR 0087)
    )
    mcp_call_timeout_s: float = Field(10.0, gt=0, le=60)
    mcp_max_response_bytes: int = Field(512 * 1024, ge=1024)
    mcp_calls_per_day: int = Field(100, ge=1)  # per person, per MCP tool
    # Google Calendar connection (connections/google.py). No client id = the feature is off.
    google_oauth_client_id: str = ""
    google_oauth_client_secret: str = ""

    # Platform admins: verified emails, e.g. ADMIN_EMAILS='["me@example.com"]'. Everyone else who
    # signs up is a normal user with a personal org (core/auth.py ``is_admin``).
    admin_emails: list[str] = []
    # Two-step sign-in (TOTP) offered in Settings: on only where Identity Platform has TOTP on
    # (infra `totp_mfa`, ADR 0050), else setting it up fails.
    totp_enabled: bool = False
    # Admins must also have signed in with a second factor (TOTP). Needs `totp_enabled`, and every
    # admin enrolled first, or they are locked out (recovery: ADMIN_MFA_REQUIRED=false).
    admin_mfa_required: bool = False

    # Job-focused coach (ADR 0023, docs/design/coach-job-focus.md). Off = one plain model call
    # per message, no tools. The turn deadline stays under Firebase Hosting's 60 s rewrite limit.
    coach_job_focus: bool = False
    # Better answers (ADR 0086), both off until measured with tests/evals/quality: think less about a
    # thank-you and more about a long request; let a web search read the pages it found.
    answer_effort_auto: bool = False
    page_reader_enabled: bool = False
    # Helpers and flows (ADR 0031): off = every /agents and /flows route answers 404 and the menu
    # entry is hidden; runs already queued still finish. The rollout switch, one per environment.
    helpers_enabled: bool = False
    # CV review for technical roles (docs/design/cv-review-technical.md): off = all its routes answer 503 cv_review_disabled.
    cv_review_enabled: bool = False
    # Notes and the web & research tools (save_note, summarise): off = /notes answers 503 notes_disabled.
    notes_enabled: bool = False
    # Results library (ADR 0046): off = every /results route answers 404 and the page is hidden.
    results_enabled: bool = False
    # Diary (ADR 0077): off = every /diary route answers 404, nothing is written, the page is hidden.
    diary_enabled: bool = False
    # Shopping tools (ADR 0085): off = they are hidden everywhere and a step that uses one says so.
    shopping_enabled: bool = False
    # Voice (ADR 0091): off = both /voice routes answer 404 and the buttons are hidden. Tokens a person
    # may use per UTC day, 25 of them a second of sound: 90 000 = about 30 minutes of long dictations or
    # 300 short turns (each call adds some), 22 500 = 15 minutes spoken.
    voice_enabled: bool = False
    voice_daily_listen_tokens: int = Field(90_000, ge=0)
    voice_daily_speak_tokens: int = Field(22_500, ge=0)
    # Draft a flow from a sentence (ADR 0048): off = POST /flows/draft answers 404 and the box is hidden.
    flow_draft_enabled: bool = False
    # The Assistant as chief (ADR 0090): plans from the chat, reports, agents asked in any chat, and
    # chatting from Telegram. Needs ``helpers_enabled``.
    chief_enabled: bool = False
    coach_max_steps: int = Field(6, ge=1, le=8)
    # Agent sessions on a piece of work (modules/work): checked before every step; the first one
    # reached stops the session with its reason.
    session_max_steps: int = Field(20, ge=1)
    # shared with the agents a session splits its work between (``work.agents``)
    session_max_ai_uses: int = Field(45, ge=1)
    session_max_minutes: int = Field(20, ge=1)
    session_max_eur: float = Field(0.90, gt=0)
    coach_turn_timeout_s: float = Field(90.0, gt=0)

    # Session policy (ADR 0024). The server enforces the absolute lifetime and the step-up age
    # from the token's ``auth_time``; the idle timeouts are enforced by the web app, which reads
    # them from GET /me. ``leeway`` absorbs clock skew between us and Firebase.
    session_absolute_days: int = Field(7, ge=1)
    session_idle_minutes: int = Field(30, ge=1)
    session_idle_minutes_remembered: int = Field(1440, ge=1)
    stepup_max_age_seconds: int = Field(300, ge=30)
    auth_time_leeway_seconds: int = Field(30, ge=0)

    # Bump when the radar consent text changes materially: radars pause until re-consent.
    radar_consent_policy_version: str = "2026-10-v1"

    # Signed pause/unsubscribe links in radar e-mails (modules/radar/links.py). No secret = no
    # links are issued and the public endpoint refuses everything.
    radar_link_secret: str | None = None
    radar_link_ttl_days: int = Field(30, ge=1)
    app_base_url: str = "http://localhost:5173"
    radar_inactive_notice_days: int = Field(53, ge=1)
    radar_failures_before_pause: int = Field(5, ge=1)

    # Kill switch for the scheduled job radar (ADR 0021); the API's "Run now" is separate.
    radar_enabled: bool = True

    # App Check (core/app_check.py). Only ENV=local may disable enforcement (no emulator
    # setup friction in local dev) — prod can never turn it off.
    app_check_enforced: bool = True

    def provider_for(self, feature: str) -> Provider:
        return self.agents[feature.split("@")[0]].provider

    def agent_model(self, feature: str | None, default: str) -> str:
        agent = self.agents.get(feature.split("@")[0]) if feature else None
        return (agent and agent.model) or default

    @property
    def gemini_auth(self) -> Literal["vertex", "api_key"]:
        """GOOGLE_GENAI_USE_VERTEXAI (the google-genai SDK's own switch) wins, else an API key if
        present, else Vertex. In prod a key counts only with ``gemini_paid_key``."""
        if (
            (self.env == "prod" and not self.gemini_paid_key)
            or self.google_genai_use_vertexai
            or not self.gemini_api_key
        ):
            return "vertex"
        return "api_key"

    def has_provider(self, provider: Provider) -> bool:
        """Whether this vendor can be called: it has a key, or a project to sign in with."""
        if provider == "gemini":
            if self.gemini_auth == "api_key":
                return True
            return bool(self.google_cloud_project)
        if provider == "qwen":
            return bool(self.qwen_base_url)
        return bool(getattr(self, f"{provider}_api_key"))

    @property
    def embed_provider(self) -> Provider:
        return self.provider_of_embeddings(self.embed_model)

    def provider_of_embeddings(self, model: str) -> Provider:
        """Who made an index: one built before a move is still read with its own model."""
        for name, models in self.provider_models.items():
            if models.embed == model:
                return name
        return "gemini"

    def _models_of(self, provider: Provider) -> ProviderModels | None:
        if provider == "qwen" and self.qwen_model_name:
            return ProviderModels(fast=self.qwen_model_name, smart=self.qwen_model_name)
        return self.provider_models.get(provider)

    @field_validator("ai_provider", mode="before")
    @classmethod
    def _blank_is_unset(cls, value: object) -> object:
        return value or None  # ``AI_PROVIDER=`` in an env file

    @model_validator(mode="after")
    def _move_to_provider(self) -> Self:
        """``ai_provider``: the same job, the other vendor's model. A job it does not do (Claude has no
        voice and no embeddings) goes to a vendor that does and has a key, else it is switched off."""
        if self.ai_provider is None:
            return self
        new = self._models_of(self.ai_provider)
        if new is None:
            raise ValueError(
                f"AI_PROVIDER={self.ai_provider} has no models (`provider_models:` in config.yaml, "
                "or QWEN_MODEL_NAME)"
            )
        agents = {}
        for name, agent in self.agents.items():
            old = self._models_of(agent.provider)
            job = {"voice_listen": "listen", "voice_speak": "speak"}.get(name)
            if job is None:
                job = "fast" if old and agent.model == old.fast else "smart"
            if agent.provider == self.ai_provider:
                agents[name] = agent
            elif provider := self._who_can(job):
                model = getattr(self._models_of(provider), job)
                agents[name] = agent.model_copy(
                    update={"provider": provider, "model": model}
                )
            else:
                agents[name] = agent
                self.voice_enabled = False  # only voice can be missing
        self.agents = agents
        if embedder := self._who_can("embed"):
            models = self._models_of(embedder)
            self.embed_model = (models and models.embed) or self.embed_model
        return self

    def _who_can(self, job: str) -> Provider | None:
        """The chosen vendor, or the first other one with a key, that has a model for ``job``."""
        assert self.ai_provider is not None
        others = [
            p
            for p in self.provider_models
            if p != self.ai_provider and self.has_provider(p)
        ]
        for provider in (self.ai_provider, *others):
            if getattr(self._models_of(provider), job, None):
                return provider
        return None

    @model_validator(mode="after")
    def _offer_only_the_chats_vendor(self) -> Self:
        """``chat_models`` lists every vendor's; a person sees those of the vendor the chat uses."""
        if coach := self.agents.get("coach"):
            self.chat_models = [
                m for m in self.chat_models if m.provider == coach.provider
            ]
        return self

    @model_validator(mode="after")
    def _admin_mfa_needs_totp(self) -> Self:
        if self.admin_mfa_required and not self.totp_enabled:
            raise ValueError(
                "ADMIN_MFA_REQUIRED needs TOTP_ENABLED (admins could not enrol)"
            )
        return self

    @model_validator(mode="after")
    def _rag_search_needs_its_service(self) -> Self:
        if self.rag_search and not self.rag_url:
            raise ValueError("RAG_SEARCH needs RAG_URL")
        return self

    @model_validator(mode="after")
    def _brevo_needs_its_key(self) -> Self:
        if self.email_backend == "brevo" and not self.brevo_api_key:
            raise ValueError("BREVO_API_KEY is required when EMAIL_BACKEND=brevo")
        return self

    @model_validator(mode="after")
    def _forbid_emulator_in_prod(self) -> Self:
        if self.env == "prod" and self.firebase_auth_emulator_host:
            raise ValueError(
                "FIREBASE_AUTH_EMULATOR_HOST must not be set when ENV=prod"
            )
        return self

    @model_validator(mode="after")
    def _forbid_local_storage_in_prod(self) -> Self:
        if (
            self.env != "local"
            and self.storage_backend == "local"
            and not self.local_storage_persistent
        ):
            raise ValueError(
                "outside ENV=local, STORAGE_BACKEND must be 'gcs' or 's3', or 'local' with "
                "LOCAL_STORAGE_PERSISTENT=true (a volume that outlives the container)"
            )
        if self.storage_backend == "s3" and not self.s3_bucket:
            raise ValueError("S3_BUCKET is required when STORAGE_BACKEND=s3")
        return self

    @model_validator(mode="after")
    def _keys_are_long_enough(self) -> Self:
        if self.secrets_backend == "env":
            try:
                key = base64.b64decode(self.secrets_key or "", validate=True)
            except ValueError:
                key = b""
            if len(key) != 32:
                raise ValueError(
                    "SECRETS_KEY must be 32 bytes in base64 (openssl rand -base64 32)"
                )
        if self.service_token and len(self.service_token) < 32:
            raise ValueError("SERVICE_TOKEN must be at least 32 characters")
        return self

    @model_validator(mode="after")
    def _kms_needs_its_key(self) -> Self:
        if self.secrets_backend == "kms" and not re.fullmatch(
            r"projects/[^/]+/locations/[^/]+/keyRings/[^/]+/cryptoKeys/[^/]+",
            self.secrets_kms_key or "",
        ):
            raise ValueError(
                "SECRETS_KMS_KEY must be a Cloud KMS key name when SECRETS_BACKEND=kms"
            )
        return self

    @model_validator(mode="after")
    def _every_agent_is_routed(self) -> Self:
        if missing := [a for a in AGENTS if a not in self.agents]:
            raise ValueError(f"config.yaml `agents:` is missing {missing}")
        return self

    @model_validator(mode="after")
    def _no_plain_http_model_in_prod(self) -> Self:
        """Models get people's CVs: in prod only over TLS, and an OpenAI-compatible server only when
        it was chosen by name (AI_PROVIDER=qwen, ADR 0097)."""
        urls = (
            self.anthropic_base_url,
            self.openai_base_url,
            self.qwen_base_url,
            self.qwen_vl_base_url,
        )
        if self.env == "prod" and any(
            url and not url.startswith("https://") for url in urls
        ):
            raise ValueError("every *_BASE_URL of a model must be https when ENV=prod")
        if (
            self.env == "prod"
            and any(
                provider == "qwen"
                for provider in (
                    *(a.provider for a in self.agents.values()),
                    *(m.provider for m in self.chat_models),
                )
            )
            and not (self.ai_provider == "qwen" and self.qwen_base_url)
        ):
            raise ValueError(
                "provider 'qwen' in ENV=prod needs AI_PROVIDER=qwen and an https QWEN_BASE_URL"
            )
        return self

    @model_validator(mode="after")
    def _forbid_disabling_app_check_in_prod(self) -> Self:
        if self.env == "prod" and not self.app_check_enforced:
            raise ValueError("APP_CHECK_ENFORCED cannot be false when ENV=prod")
        return self


@lru_cache
def get_settings() -> Settings:
    """FastAPI dependency: one cached instance per process. Env vars are read once at
    process start in this codebase (see tests/conftest.py), so caching is safe; a test
    that truly needs a different Settings overrides this dependency, not the environment."""
    return Settings()  # type: ignore[call-arg]  # fields are populated from the environment
