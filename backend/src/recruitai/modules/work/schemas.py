from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from recruitai.modules.coach.schemas import (
    MAX_FILES_PER_MESSAGE,
    ChatFileOut,
    ModelChoice,
)
from recruitai.modules.documents.library_schemas import BoxOut, ScopeIds, ScopeItem
from recruitai.modules.work.loop import Arg
from recruitai.modules.work.todo import TodoItem

MESSAGE_CHARS = 8_000

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


Message = Annotated[Text, StringConstraints(max_length=MESSAGE_CHARS)]


class WorkIn(BaseModel):
    title: Annotated[Text, StringConstraints(max_length=200)]
    group: Annotated[Text, StringConstraints(max_length=64)] | None = None
    scope: ScopeIds | None = None
    message: Message | None = Field(
        None,
        description="A first message: an agent session starts on the work at once.",
    )


class WorkOut(BaseModel):
    id: UUID
    title: str
    group: str | None
    status: Literal["open", "done", "archived"]
    created_at: datetime


class SessionIn(BaseModel):
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=MESSAGE_CHARS)
    ] = ""
    file_ids: list[UUID] = Field(
        default_factory=list,
        max_length=MAX_FILES_PER_MESSAGE,
        description="Files uploaded to this work, to send with the message.",
    )
    model: ModelChoice = None
    agent_id: UUID | None = Field(
        None, description="The agent that works on it; none = you, at level 3."
    )

    @model_validator(mode="after")
    def _says_something(self) -> "SessionIn":
        if not self.message and not self.file_ids:
            raise ValueError("a message needs text or a file")
        return self


class SessionStarted(BaseModel):
    session_id: UUID
    task_id: UUID | None = Field(
        description="Null when the message joined the session already running."
    )


class WorksOut(BaseModel):
    items: list[WorkOut]
    next: UUID | None = Field(
        description="Cursor for the next page, or null at the end."
    )


class WorkMessageOut(BaseModel):
    id: UUID
    role: Literal["person", "agent"]
    text: str
    session_id: UUID | None
    created_at: datetime
    files: list[ChatFileOut] = Field(
        default=[], description="Sent with the message (yours only)."
    )


class SessionOut(BaseModel):
    id: UUID
    agent_id: UUID | None
    status: Literal["running", "waiting", "done", "failed"]
    reason: str | None = Field(description="Why it stopped: a reason code, or null.")
    stopped_by: Literal["steps", "ai_uses", "minutes", "eur"] | None = Field(
        description="The limit it reached, if any. On a `done` session: it answered with what it had."
    )
    can_resume: bool = Field(
        False, description="It failed or was stopped, and can go on from its last step."
    )
    ai_uses: int
    created_at: datetime
    ended_at: datetime | None
    todo: list[TodoItem] = Field(
        default=[],
        description="Its to-do list as it stands; empty for a simple request.",
    )


class WorkScopeIn(BaseModel):
    scope: ScopeIds


class WorkDetail(WorkOut):
    scope: list[ScopeItem] = Field(
        description="Where its sessions search the library; empty = the whole library."
    )
    messages: list[WorkMessageOut] = Field(
        description="The newest messages, oldest first."
    )
    sessions: list[SessionOut] = Field(description="The newest sessions, newest first.")


class StepAgent(BaseModel):
    """An agent that does a part of a step, in a session of its own (``/sessions/{id}/steps``)."""

    id: UUID
    title: str = Field(description="Its task, shortened.")
    state: Literal["running", "waiting", "done", "failed"]
    tool_id: str | None = Field(description="The tool of its newest step.")
    steps: int


class SessionStepOut(BaseModel):
    """One step of a session, for "How I got this"."""

    id: UUID
    n: int
    title: str = Field(
        description='The tool it ran, "answer", or "plan" while deciding.'
    )
    state: Literal["queued", "planning", "planned", "acting", "ok", "failed", "waiting"]
    tool_id: str | None
    thought: str = Field(
        description="What the model reasoned before choosing this step."
    )
    notes: str = Field(
        description="The agent's working notes at this step (what is settled, what is open), or empty."
    )
    reason: str | None = Field(description="A reason code, or a tool's own error code.")
    inputs: dict[str, str] = Field(description="What the step gives its tool.")
    result: dict[str, str] | None = Field(
        description="The tool's answer as stored (shortened), or null."
    )
    todo: list[TodoItem] = Field(
        default=[], description="The session's to-do list after this step."
    )
    agents: list[StepAgent] = Field(
        default=[],
        description="The agents that shared the step, when it split the work.",
    )


class CitePoint(BaseModel):
    page: int = Field(description="Page number, starting at 1.")
    boxes: list[BoxOut] = Field(
        description="The quote's line boxes on that page, for the reader's highlight."
    )


class SourceOut(BaseModel):
    """One quote the work's agent kept: from a web page read then, or from a library item."""

    id: UUID
    kind: Literal["web", "library"]
    quote: str
    url: str | None
    title: str | None
    document_id: UUID | None = Field(
        description="The library item (the reader's `doc`)."
    )
    cite: CitePoint | None = Field(
        description="Where the quote is (the reader's `cite`)."
    )
    session_id: UUID
    created_at: datetime


class SourcesOut(BaseModel):
    items: list[SourceOut]
    next: UUID | None = Field(
        description="Cursor for the next page, or null at the end."
    )


class ClaimOut(BaseModel):
    """A sentence the agent stated, with the quotes it rests on. ``verified`` is set by code: every
    quote was found in its stored source. An unverified claim is kept and shown as not checked."""

    id: UUID
    text: str
    verified: bool
    evidence_ids: list[UUID] = Field(description="The sources (ids) it quotes.")
    session_id: UUID
    created_at: datetime


class ClaimsOut(BaseModel):
    items: list[ClaimOut]
    next: UUID | None = Field(
        description="Cursor for the next page, or null at the end."
    )


class ReviewEdit(BaseModel):
    inputs: list[Arg] = Field(
        max_length=10, description="The tool's inputs, as you want them sent."
    )


class ReviewReject(BaseModel):
    note: Annotated[Text, StringConstraints(max_length=500)] | None = Field(
        None, description="Why not: the agent reads it before its next step."
    )


class ReviewOut(BaseModel):
    session_id: UUID
    status: Literal["running", "waiting", "done", "failed"] = Field(
        description="The session after your decision; its next steps stream as events."
    )


class TracePassage(BaseModel):
    """Something a step read: a library passage (`document_id`, `page`) or a web page (`url`)."""

    document_id: UUID | None
    url: str | None
    title: str | None
    page: int | None
    quote: str = Field(description="Shortened to 300 characters.")
    evidence_id: UUID | None = Field(
        description="Set when the agent kept it as a source."
    )


class TraceClaim(BaseModel):
    id: UUID
    text: str
    verified: bool
    evidence_ids: list[UUID]


class TraceStep(BaseModel):
    """One step of a session as it happened, for the Work side pane."""

    n: int
    tool_id: str | None
    state: Literal["queued", "planning", "planned", "acting", "ok", "failed", "waiting"]
    started_at: datetime
    ended_at: datetime | None
    ms: int | None
    query: str | None = Field(description="What the step asked its tool, as one line.")
    plan_summary: str | None = Field(description="What the model decided, as one line.")
    passages: list[TracePassage]
    claims: list[TraceClaim] = Field(
        description="What the agent stated from this step."
    )


class TraceOut(BaseModel):
    session_id: UUID
    steps: list[TraceStep]
