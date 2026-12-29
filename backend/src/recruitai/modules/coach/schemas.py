"""Coach DTOs (ADR 0016). A conversation is persisted org-scoped data; every turn sends the
stored history to the model explicitly (the gateway itself keeps no memory)."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AliasChoices, BaseModel, Field, model_validator

from recruitai.core.inbox import Kind
from recruitai.modules.documents.library_schemas import ScopeIds, ScopeItem

Role = Literal["user", "assistant"]
ConversationKind = Literal["chat", "assistant"]
MAX_MESSAGE_CHARS = 4000
MAX_FILES_PER_MESSAGE = 5


class ConversationIn(BaseModel):
    job_id: UUID | None = Field(
        None,
        description="A job from the inbox to discuss. Optional: general career advice.",
    )
    agent_id: UUID | None = Field(
        None, description="A helper to chat with. Optional: null is the default coach."
    )
    flow_id: UUID | None = Field(
        None,
        description="A flow to chat with: its agents answer as a team. Not with ``agent_id``.",
    )
    scope: ScopeIds | None = Field(
        None,
        description="Where to search the library; null = as the flow does, else all of it.",
    )


class ConversationPatch(BaseModel):
    """Only what is sent changes."""

    job_id: UUID | None = Field(
        None,
        description="The job to focus on (replaces the current one), or null to detach.",
    )
    scope: ScopeIds | None = None

    @model_validator(mode="after")
    def _changes_something(self) -> "ConversationPatch":
        if "job_id" not in self.model_fields_set and self.scope is None:
            raise ValueError("nothing to change")
        return self


ModelChoice = Annotated[
    str | None,
    Field(
        max_length=64,
        description="One of ``chat_models`` of ``/me``; none = the app chooses (ADR 0079).",
    ),
]


class RegenerateIn(BaseModel):
    model: ModelChoice = None


class MessageIn(BaseModel):
    content: str = Field("", max_length=MAX_MESSAGE_CHARS)
    file_ids: list[UUID] = Field(
        default_factory=list,
        max_length=MAX_FILES_PER_MESSAGE,
        description="Files uploaded to this conversation, to send with the message.",
    )
    model: ModelChoice = None
    spoken: bool = Field(
        False, description="Said aloud, and the answer will be: a short, fast one."
    )

    @model_validator(mode="after")
    def _says_something(self) -> "MessageIn":
        if not self.content and not self.file_ids:
            raise ValueError("a message needs text or a file")
        return self


class ChatFileOut(BaseModel):
    """A file of one chat (ADR 0073) or one work (ADR 0079). ``mime`` is what we found in it, not what the browser said."""

    id: UUID
    name: str
    mime: str
    size: int
    pages: int = Field(description="Of a PDF; 1 for anything else.")
    truncated: bool = Field(description="Too long: its end was not kept.")
    message_id: UUID | None = Field(
        validation_alias=AliasChoices("sent_with", "message_id"),
        description="Null until it is sent.",
    )
    created_at: datetime


class ChatFileDetail(ChatFileOut):
    url: str = Field(description="Where the API sends the file. Needs the sign-in.")
    text: str = Field(
        description="The start of what the agent reads; empty for an image or a scan."
    )


class FocusJob(BaseModel):
    job_id: UUID
    title: str | None
    company: str | None


class Citation(BaseModel):
    title: str
    uri: str = Field(
        description="A web page, or `/library?doc=<id>&page=<n>` for a paper."
    )
    domain: str | None = None
    document_id: UUID | None = Field(None, description="The library item, for a paper.")
    page: int | None = Field(None, description="Page number (from 1), for a paper.")
    quote: str | None = Field(
        None, max_length=300, description="The passage, shortened."
    )


class StepMeta(BaseModel):
    tool: str
    status: Literal["done", "error"]
    ms: int
    agent_id: UUID | None = Field(
        default=None, description="The agent asked, in a flow's chat."
    )
    agent: str | None = Field(default=None, description="Its name when it was asked.")
    why: str | None = Field(
        default=None, description="Why it was chosen, in the lead's words."
    )
    untrusted: bool = Field(
        default=False,
        description="The agent could read text from strangers (a web page).",
    )


class TeamPoint(BaseModel):
    """One statement of a flow chat's answer and where code found it."""

    text: str
    backed: Literal["source", "agent", "none"] = Field(
        description="`source`: its quote is in something the team read; `agent`: only in an "
        "agent's own report; `none`: no quote was found."
    )
    who: str = Field(
        default="", description="The agent that read or reported it; empty: your data."
    )
    quote: str = ""


class TeamCheck(BaseModel):
    """The check of a flow chat's answer (ADR 0070): quotes looked up by code, not a confidence."""

    points: list[TeamPoint] = Field(default_factory=list)
    missing: str = Field(
        default="", description="What the request asked and the answer lacks."
    )


class TokenUse(BaseModel):
    """What the model's provider counted for a whole reply (all its model calls)."""

    input: int
    output: int = Field(
        description="Everything the model produced, its thinking included."
    )
    thinking: int = Field(
        description="The part of output spent thinking before answering."
    )


class JobRef(BaseModel):
    job_id: UUID
    content_hash: str = Field(description="sha256 of the job data used for this reply.")


ActionStatus = Literal["pending", "done", "cancelled", "failed", "expired"]


class ProposalMeta(BaseModel):
    """A card the reply proposed (ADR 0042). The SSE ``proposal`` event carries the same fields
    except ``status`` and ``code``. In ``GET .../messages`` both are read live from the action, so
    a card re-renders with its current state after a reload (pending older than 24 h: expired).
    ``summary`` is built by the server from ``args``; ``untrusted``: suggested after outside content
    (a web page, a job ad) was read."""

    action_id: UUID
    tool: str
    summary: str
    args: dict[str, str]
    untrusted: bool
    status: ActionStatus = "pending"
    code: str | None = None
    # GET only, once done: the tool's outputs as clipped text; the ``*_id`` ones are for links
    result: dict[str, str] | None = None


class InboxMeta(BaseModel):
    """An item the app posted to the Assistant conversation (ADR 0042): no model wrote it."""

    kind: Kind
    link: str | None = Field(
        None, description="An app path, e.g. /automations/runs/{id}."
    )


class MessageMeta(BaseModel):
    """What an assistant reply was grounded in (stored with the message, ``schema_version`` 1)."""

    schema_version: Literal[1] = 1
    prompt_version: str
    model: str
    job_ref: JobRef | None = None
    context: dict[str, Any] = Field(
        default_factory=dict,
        description="What the prompt held: lengths and truncation flags of job, profile, fit, history.",
    )
    steps: list[StepMeta] = Field(default_factory=list)
    thought: str = Field(
        default="", description="The model's own summary of its reasoning (clipped)."
    )
    usage: TokenUse | None = None
    citations: list[Citation] = Field(default_factory=list)
    queries: list[str] = Field(default_factory=list)
    search_suggestions_html: str | None = Field(
        default=None,
        description="Google Search Suggestion markup; render unmodified in a sandboxed iframe.",
    )
    degraded: list[str] = Field(
        default_factory=list,
        description="Notice codes: web_unavailable, web_failed, step_limit, turn_timeout, tool_error, "
        "check_failed, file_not_shown, sensitive_hidden, blocked.",
    )
    actions: list[ProposalMeta] = Field(
        default_factory=list,
        description="Actions this reply proposed; confirm or cancel with POST .../actions/{action_id}.",
    )
    inbox: InboxMeta | None = None
    check: TeamCheck | None = Field(
        default=None, description="Only when a flow's agents were asked."
    )


RatingReason = Literal["wrong", "too_long", "missed", "bad_source", "other"]


class RatingIn(BaseModel):
    """``rating`` null takes the rating back; reason and note are kept for a thumbs down only."""

    rating: Literal[-1, 1] | None
    reason: RatingReason | None = None
    note: str | None = Field(None, max_length=300)


class RatingOut(BaseModel):
    rating: Literal[-1, 1]
    reason: RatingReason | None
    note: str | None


class MessageOut(BaseModel):
    id: UUID
    role: Role
    content: str
    created_at: datetime
    meta: MessageMeta | None = None
    rating: RatingOut | None = Field(
        default=None, description="Your own, on an answer."
    )
    files: list[ChatFileOut] = Field(default_factory=list)


class ConversationSummary(BaseModel):
    id: UUID
    job_id: UUID | None
    kind: ConversationKind = Field(
        "chat",
        description="'assistant': the inbox conversation (GET /coach/assistant).",
    )
    title: str | None = Field(
        description="The first message, clipped, or its first file's name; null if none was sent."
    )
    updated_at: datetime


class ConversationOut(BaseModel):
    id: UUID
    candidate_id: UUID | None = Field(description="Null when the user had no CV yet")
    job_id: UUID | None
    agent_id: UUID | None
    flow_id: UUID | None
    kind: ConversationKind = "chat"
    started_at: datetime
    focus: FocusJob | None = None
    scope: list[ScopeItem] = Field(
        description="Where this chat searches the library; empty = all of it."
    )


class ActionDecision(BaseModel):
    decision: Literal["confirm", "cancel"]


class ActionOutcome(BaseModel):
    """``done``: ``result`` holds the tool's outputs as clipped text (``run_id``, ``score``...), if any.
    ``failed``: ``code`` says why (``tool_off``, ``cap_reached``, ``memory_full``, ``no_job``,
    ``tool_failed``...)."""

    status: Literal["done", "cancelled", "failed"]
    result: dict[str, str] | None = None
    code: str | None = None
