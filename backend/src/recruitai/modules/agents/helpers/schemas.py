"""Helper DTOs (ADR 0031). Every bound here is repeated by a DB CHECK or enforced again in the
service: the client is never trusted."""

from datetime import datetime
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from recruitai.ai.prompts.roles import MAX_PREFERENCES, ROLES
from recruitai.core import tools as registry
from recruitai.core.step_events import StepEvent
from recruitai.modules.agents.base import Strict
from recruitai.modules.agents.helpers.models import Agent

# Every helper step also takes this optional input, so anything can be handed to any helper (a helper
# that declares no input of its own would otherwise have nothing to receive).
EXTRA_INPUT = "info"
NAME = r"^[a-z][a-z0-9_]{0,31}$"
# Names that would collide with pydantic attributes or with the <data> blocks a helper receives.
CONTEXT_NAMES = {"profile", "job", "fit"}
MAX_INPUTS = 6
MAX_FIELDS = 12
MAX_INPUT_CHARS = (
    20_000  # per run, all inputs together (also the hand-off cap, ADR 0031)
)
ContextSource = Literal["profile", "job", "fit", "memory", "situation"]
# The tools a helper may call in chat (ADR 0039): registry ids with chat=True. 12 at most (AP-01
# spike: tool choice slips beyond that). The default is the coach's own set.
MAX_TOOLS = 12
DEFAULT_TOOLS = ["profile_read", "job_lookup", "fit_read", "web_search"]


READ_PAGE = "read_page"  # for an agent's runs (ADR 0069); the chat reads pages with web_research (ADR 0082)


def agent_tool(id: str) -> bool:
    """What an agent may be given. Writes and capped tools too: in chat they only propose, the
    user confirms (ADR 0042)."""
    tool = registry.all().get(id)
    return tool is not None and (
        id == READ_PAGE or (tool.chat and tool.effect != "outside")
    )


FieldName = Annotated[str, StringConstraints(pattern=NAME)]


def _check_name(name: str) -> str:
    if hasattr(BaseModel, name) or name.startswith("model_") or name in CONTEXT_NAMES:
        raise ValueError(f"'{name}' is a reserved name")
    return name


MAX_VERSIONS = 100  # versions are pinned by runs and flows, so they are never pruned


class Avatar(BaseModel):
    """Parameters only, never markup: the web renders them (no uploads, no SVG injection)."""

    seed: UUID
    body: int = Field(ge=0, le=7)
    palette: int = Field(ge=0, le=11)
    eyes: int = Field(ge=0, le=5)
    accessory: int = Field(ge=0, le=7)


class InputField(BaseModel):
    name: FieldName
    label: str = Field(min_length=1, max_length=60)
    required: bool = True

    @model_validator(mode="after")
    def _name(self) -> Self:
        _check_name(self.name)
        return self


class OutputField(BaseModel):
    name: FieldName
    type: Literal["text", "number", "boolean", "choice", "list"]
    options: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] = []

    @model_validator(mode="after")
    def _check(self) -> Self:
        _check_name(self.name)
        if self.type == "choice":
            if not 2 <= len(self.options) <= 8 or len(set(self.options)) != len(
                self.options
            ):
                raise ValueError("a choice needs 2 to 8 distinct options")
        elif self.options:
            raise ValueError("only a choice has options")
        return self


class OutputSpec(BaseModel):
    kind: Literal["text", "fields"]
    fields: list[OutputField] = []

    @model_validator(mode="after")
    def _check(self) -> Self:
        if self.kind == "text" and self.fields:
            raise ValueError("a text result has no fields")
        if self.kind == "fields":
            if not 1 <= len(self.fields) <= MAX_FIELDS:
                raise ValueError(f"1 to {MAX_FIELDS} fields")
            if len({f.name for f in self.fields}) != len(self.fields):
                raise ValueError("duplicate field names")
        return self


Role = Literal["custom", "letter", "interview", "cv_advice"]
ROLE_CONTEXT: list[ContextSource] = ["profile", "job", "fit"]  # what every role reads


class VersionSpec(BaseModel):
    """What a version is: the part a user edits and a run pins. A built-in ``role`` brings its own
    tested prompt, inputs, context and output format (set here, not editable); ``instructions``
    are then only preferences added after it."""

    role: Role = "custom"
    instructions: str = Field("", max_length=4000)
    model_tier: Literal["fast", "smart"] = "fast"
    inputs: list[InputField] = Field(default=[], max_length=MAX_INPUTS)
    context_sources: list[ContextSource] = []
    output: OutputSpec = OutputSpec(kind="text")
    tools: list[str] = Field(
        default_factory=lambda: list(DEFAULT_TOOLS), max_length=MAX_TOOLS
    )
    # Off: the tools serve chat only. On: a run (Try it, a flow step) may also call its read tools
    # first, at the cost of one planning call (helpers.runner.usable). Opt-in, so older helpers
    # do not start spending more.
    run_tools: bool = False

    @field_validator("tools")
    @classmethod
    def _tools(cls, tools: list[str]) -> list[str]:
        if len(set(tools)) != len(tools):
            raise ValueError("duplicate tools")
        if bad := [t for t in tools if not agent_tool(t)]:
            raise ValueError(f"'{bad[0]}' is not a tool a helper can use")
        return tools

    @model_validator(mode="after")
    def _check(self) -> Self:
        if self.role != "custom":
            if len(self.instructions) > MAX_PREFERENCES:
                raise ValueError(
                    f"preferences are limited to {MAX_PREFERENCES} characters"
                )
            self.inputs = []
            self.context_sources = list(ROLE_CONTEXT)
            self.output = OutputSpec.model_validate(ROLES[self.role]["output"])
            return self
        if len({i.name for i in self.inputs}) != len(self.inputs):
            raise ValueError("duplicate input names")
        if len(set(self.context_sources)) != len(self.context_sources):
            raise ValueError("duplicate context sources")
        if not self.instructions.strip():
            raise ValueError("instructions are empty")
        return self


Note = Annotated[str, StringConstraints(max_length=200)]


class AgentCreate(Strict):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field("", max_length=200)
    avatar: Avatar | None = None  # None = derived from the new id
    spec: VersionSpec
    note: Note = ""

    @model_validator(mode="after")
    def _name(self) -> Self:
        if not self.name.strip():
            raise ValueError("name is empty")
        return self


class AgentPatch(Strict):
    name: str | None = Field(None, min_length=1, max_length=80)
    description: str | None = Field(None, max_length=200)
    avatar: Avatar | None = None
    reviewer_id: UUID | None = Field(
        None,
        description="The higher agent that reviews its waiting steps; null clears it.",
    )  # sent as null on purpose = clear: see ``model_fields_set``

    @model_validator(mode="after")
    def _name(self) -> Self:
        if self.name is not None and not self.name.strip():
            raise ValueError("name is empty")
        return self


class VersionCreate(Strict):
    based_on: int = Field(ge=1, description="The version the editor started from")
    spec: VersionSpec
    note: Note = ""


class AgentVersionOut(BaseModel):
    id: UUID
    agent_id: UUID
    version: int
    spec: VersionSpec
    note: str
    created_at: datetime


class AgentOut(BaseModel):
    id: UUID
    name: str
    description: str
    avatar: Avatar
    current_version: int
    level: int = Field(
        description="0 read only, 1 research, 2 draft, 3 act with your OK, 4 act on its own"
        " within your permissions"
    )
    archived: bool
    reviewer_id: UUID | None = None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, a: Agent) -> Self:
        return cls(
            id=a.id,
            name=a.name,
            description=a.description,
            avatar=Avatar.model_validate(a.avatar),
            current_version=a.current_version,
            level=a.level,
            archived=a.archived_at is not None,
            reviewer_id=a.reviewer_id,
            created_at=a.created_at,
            updated_at=a.updated_at,
        )


class AgentListItem(AgentOut):
    tools: list[
        str
    ]  # the current version's chat tools: the list needs no detail request


class AgentDetail(AgentOut):
    version_id: UUID  # the current version's id: what a flow node pins
    spec: VersionSpec


class RunInputs(Strict):
    """What one trial run is handed: named texts (within the hand-off cap) and the job it is about.
    Shared by the agent editor's Try-it and the Tools page's "Try" (ADR 0043)."""

    inputs: dict[FieldName, str] = Field(default_factory=dict, max_length=12)
    job_id: UUID | None = None

    @model_validator(mode="after")
    def _size(self) -> Self:
        if sum(len(v) for v in self.inputs.values()) > MAX_INPUT_CHARS:
            raise ValueError(f"inputs are limited to {MAX_INPUT_CHARS} characters")
        return self


class TrialIn(RunInputs):
    """Runs a draft (unsaved) spec: the editor's Try-it panel. Nothing is stored."""

    spec: VersionSpec


class TrialOut(BaseModel):
    result: dict[str, Any]
    model: str
    latency_ms: int
    # plan → tool calls → answer; a tool call's ``detail`` is plain, untrusted text
    events: list[StepEvent] = []


class LevelIn(Strict):
    level: int = Field(
        ge=0,
        le=4,
        description="0 read only, 1 research, 2 draft, 3 act with your OK, 4 act on its own"
        " within your permissions (needs a recent sign-in)",
    )


class PauseOut(BaseModel):
    paused_at: datetime | None = Field(
        description="When every agent was paused; null when they may act"
    )


class PermissionIn(Strict):
    """Lets a level-4 agent use one outside tool on one target without asking, a few times a day."""

    tool_id: str = Field(min_length=1, max_length=64)
    target: str = Field(
        min_length=1,
        max_length=320,
        description="Who or what it may act on, e.g. the e-mail address or the Telegram chat",
    )
    agent_id: UUID | None = Field(None, description="One agent; none = all your agents")
    daily_cap: int = Field(
        ge=1, description="Uses a day; at most the tool's own daily limit"
    )
    expires_at: datetime | None = Field(
        None, description="At most 90 days ahead; none = in 90 days"
    )


class PermissionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    tool_id: str
    target: str | None
    agent_id: UUID | None
    daily_cap: int
    expires_at: datetime | None
    created_at: datetime


class PermissionPage(BaseModel):
    items: list[PermissionOut]
    next: str | None = Field(
        None, description="Always null: the live permissions fit in one page"
    )


class SkillOut(BaseModel):
    """A skill: a short set of instructions an agent follows in its sessions."""

    id: UUID
    agent_id: UUID | None = Field(
        description="The agent it shapes, or null when it applies to every agent"
    )
    name: str
    instructions: str = Field(description="The current version of the text")
    version: int = Field(
        description="Current version; send it back as based_on to edit"
    )
    enabled: bool = Field(description="Only turned-on skills are read in sessions")
    created_at: datetime


class SkillList(BaseModel):
    items: list[SkillOut]


class SkillCreate(Strict):
    """A new skill. Leave agent_id empty for one that every agent follows."""

    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]
    instructions: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)
    ]
    agent_id: UUID | None = None
    enabled: bool = True


class SkillPatch(Strict):
    """Change the name, turn it on or off, or write a new version of the instructions (then
    send based_on, the version you started from)."""

    name: (
        Annotated[
            str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
        ]
        | None
    ) = None
    enabled: bool | None = None
    instructions: (
        Annotated[
            str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)
        ]
        | None
    ) = None
    based_on: int | None = Field(
        None,
        ge=1,
        description="The version the editor started from; needed with instructions",
    )
