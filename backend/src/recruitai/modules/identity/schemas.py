"""Response DTOs for the identity module (ARCHITECTURE.md §4.2, walkthrough §3 Flow A)."""

from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, model_validator

from recruitai.core.language import Language


class UserOut(BaseModel):
    id: UUID
    email: str
    display_name: str | None


class OnboardingOut(BaseModel):
    has_profile: bool


class SessionPolicyOut(BaseModel):
    """What the web app enforces on the client (ADR 0024); the server enforces the rest."""

    idle_minutes: int
    idle_minutes_remembered: int
    absolute_days: int
    stepup_max_age_seconds: int


# A saved Jobs filter is a small string map (the UI owns its keys); bounded at the API edge.
JobViews = list[
    Annotated[dict[str, Annotated[str, Field(max_length=100)]], Field(max_length=8)]
]


MAX_TODAY_BLOCKS = 12


class TodayBlock(BaseModel):
    """One block of the Today page (ADR 0074): a built-in one, or the latest result of a flow.
    It only points at a flow; what it shows is read through the flow's own, org-scoped routes."""

    kind: Literal[
        "calendar",
        "checklist",
        "needs",
        "todo",
        "running",
        "results",
        "flow",
        "diary",
    ]
    column: Literal["left", "right"]
    title: str | None = Field(
        None,
        max_length=60,
        pattern=r"^[^\x00-\x1f]*$",
        description="The person's own name for it.",
    )
    flow_id: UUID | None = None

    @model_validator(mode="after")
    def _flow(self) -> Self:
        if (self.kind == "flow") != (self.flow_id is not None):
            raise ValueError("a flow block names its flow, and no other block does")
        return self


def _layout(blocks: list[TodayBlock]) -> list[TodayBlock]:
    if len({(b.kind, b.flow_id) for b in blocks}) != len(blocks):
        raise ValueError("a block is there twice")
    if not any(b.kind == "needs" for b in blocks):
        raise ValueError("the reviews that wait for you cannot be removed")
    return blocks


TodayLayout = Annotated[
    list[TodayBlock], Field(max_length=MAX_TODAY_BLOCKS), AfterValidator(_layout)
]


class ChatModelOut(BaseModel):
    id: str = Field(description="Sent back as ``model`` with a message.")
    name: str
    kind: Literal["fast", "careful"]


class MeResponse(BaseModel):
    user: UserOut
    active_org_id: UUID
    onboarding: OnboardingOut
    is_admin: bool = False
    email_reminders: bool = True
    index_new_papers: bool = True
    weekly_goal: int | None = None
    language: Language = "en"
    job_views: JobViews = []
    today_blocks: list[TodayBlock] | None = None
    helpers_enabled: bool = False
    cv_review_enabled: bool = False
    results_enabled: bool = False
    diary_enabled: bool = False
    voice_enabled: bool = False
    flow_draft_enabled: bool = False
    chief_enabled: bool = False
    totp_enabled: bool = False
    chat_models: list[ChatModelOut] = Field(
        default=[], description="Models the person may pick in a chat or a work."
    )
    session: SessionPolicyOut


class AdminUserOut(BaseModel):
    """Metadata only: no CV, letter or job content ever reaches the admin screens."""

    id: UUID
    email: str
    display_name: str | None
    created_at: datetime
    last_active_at: datetime | None
    blocked: bool


class AdminUserList(BaseModel):
    items: list[AdminUserOut]
    total: int


class UserCounts(BaseModel):
    total: int
    new_7d: int
    new_30d: int
    active_7d: int
    active_30d: int


class DayCount(BaseModel):
    day: str
    count: int


class ContentCounts(BaseModel):
    profiles: int
    jobs: int
    letters: int
    applications: int


class AiUsage(BaseModel):
    feature: str
    calls: int
    errors: int
    input_tokens: int
    output_tokens: int


class AdminStats(BaseModel):
    users: UserCounts
    signups_by_day: list[DayCount]
    content: ContentCounts
    applications_by_status: dict[str, int]
    ai_last_30d: list[AiUsage]
    ai_calls_unverified_30d: int


class PreferencesIn(BaseModel):
    """Send only what changes; ``weekly_goal: null`` switches the goal off and
    ``today_blocks: null`` brings the standard Today page back."""

    email_reminders: bool | None = None
    index_new_papers: bool | None = None
    weekly_goal: int | None = Field(None, ge=1, le=50)
    language: Language | None = None
    job_views: JobViews | None = Field(None, max_length=20)
    today_blocks: TodayLayout | None = None


class AiFeatureOut(BaseModel):
    feature: str
    provider: str
    model: str | None
    default: str
    overridden: bool
    prompt_version: str | None
    calls: int
    errors: int
    avg_latency_ms: int
    p95_latency_ms: int
    input_tokens: int
    output_tokens: int


class AiChangeOut(BaseModel):
    feature: str
    old_value: str | None
    new_value: str | None
    at: datetime


class AiConsoleOut(BaseModel):
    features: list[AiFeatureOut]
    allowed_models: dict[str, list[str]]
    changes: list[AiChangeOut]


class AiOverrideIn(BaseModel):
    provider: str = Field(..., max_length=20)
    model: str = Field(..., max_length=100)


class AiCallOut(BaseModel):
    feature: str
    model: str
    status: str
    input_tokens: int
    output_tokens: int
    at: datetime
