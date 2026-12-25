"""The diary's shapes (ADR 0077): dated facts read by code, and a story that cites them."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import available_timezones

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

Period = Literal["day", "week", "month"]
Status = Literal["writing", "ready", "quiet", "failed"]
FactKind = Literal[
    "todo",
    "application",
    "interview",
    "job",
    "letter",
    "cv_review",
    "fit",
    "note",
    "paper",
    "work",
    "flow_run",
    "chat",
    "event",
]
MAX_FACTS = 200
FULL_DAY = 8  # done facts that make a day worth a page of its own
SUMMARY_MAX = 4000
OWN_WORDS_MAX = 10_000


def _timezone(value: str) -> str:
    if value not in available_timezones():
        raise ValueError("unknown time zone")
    return value


Timezone = Annotated[str, Field(max_length=64), AfterValidator(_timezone)]


class DiaryFact(BaseModel):
    ref: str = Field(description="`<kind>:<source id>`; what a story line cites.")
    kind: FactKind
    state: Literal["done", "open"]
    title: str
    detail: str | None = Field(
        None, description="A code or a short value, e.g. the new application status."
    )
    at: datetime
    link: str | None = Field(None, description="A path of this app.")


class Facts(BaseModel):
    facts: list[DiaryFact]
    counts: dict[FactKind, int] = Field(description="Done facts, all of them.")
    facts_left_out: int = 0


class StoryLine(BaseModel):
    text: str
    facts: list[str] = Field(description="The `ref`s this line rests on, never empty.")


class Story(BaseModel):
    summary: list[StoryLine]
    highlights: list[StoryLine]
    open: list[StoryLine]
    ideas: list[str]


class DiaryPreview(Facts):
    """What the current period holds so far: read live, no AI, nothing stored."""

    period: Period
    starts_on: date
    ends_on: date
    page_id: UUID | None = Field(None, description="Its page, when one is written.")


class DiaryPageItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    period: Period
    starts_on: date
    ends_on: date
    status: Status
    excerpt: str | None = Field(None, description="The first words of its summary.")


class DiaryPageList(BaseModel):
    items: list[DiaryPageItem]
    next_before: date | None = Field(None, description="Pass as `before` for more.")


class DiaryPageOut(DiaryPageItem, Facts):
    story: Story | None
    edited_summary: str | None
    own_words: str
    error_code: str | None
    written_at: datetime | None


class DiaryWrite(BaseModel):
    period: Period
    on: date = Field(description="Any day of the period; not in the future.")
    timezone: Timezone


class DiaryAccepted(BaseModel):
    page_id: UUID


class DiaryPagePatch(BaseModel):
    """Only the fields sent change. ``edited_summary: null`` brings the written one back."""

    edited_summary: str | None = Field(None, max_length=SUMMARY_MAX)
    own_words: str | None = Field(None, max_length=OWN_WORDS_MAX)


class DiarySettings(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    automatic: bool = False
    full_days: bool = True
    include_calendar: bool = False
    include_chats: bool = False
    timezone: Timezone = "Europe/Paris"
