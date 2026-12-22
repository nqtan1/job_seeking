"""DTOs of ``/tools`` (ADR 0039, 0043). Names and descriptions are not here: the web translates them."""

from datetime import datetime

from pydantic import BaseModel

from recruitai.core.authority import can_grant, tool_level
from recruitai.core.tool_calls import Reason, State
from recruitai.core.tools import Effect, Field, Tool
from recruitai.modules.agents.flows.graph import step_fields
from recruitai.modules.agents.helpers.schemas import RunInputs


class ToolInput(BaseModel):
    name: str
    required: bool


class FieldOut(BaseModel):
    """One setting a person can edit (contracts §6); ``label_key`` is an i18n key."""

    key: str
    kind: str
    label_key: str
    required: bool
    choices: list[str]
    min: int | None
    max: int | None

    @classmethod
    def of(cls, f: Field) -> "FieldOut":
        return cls(
            key=f.key,
            kind=f.kind,
            label_key=f.label_key,
            required=f.required,
            choices=list(f.choices),
            min=f.min,
            max=f.max,
        )


class ToolOut(BaseModel):
    id: str
    pack: str
    inputs: list[ToolInput]
    outputs: list[str]
    effect: Effect
    ai_uses: int
    daily_cap: int | None
    needs_job: bool
    chat: bool
    page: str | None
    mcp: bool  # served by the tools service: the Tools page can try it
    settings: list[FieldOut]  # what can be set on a flow step of this tool
    level: int  # 0-4, computed from the tool (contracts §2), never stored
    grantable: (
        bool  # a standing permission can match it (the Agents screen offers only these)
    )

    @classmethod
    def of(cls, t: Tool) -> "ToolOut":
        return cls(
            id=t.id,
            pack=t.pack,
            inputs=[ToolInput(name=n, required=r) for n, r in t.inputs],
            outputs=list(t.outputs),
            effect=t.effect,
            ai_uses=t.ai_uses,
            daily_cap=t.cap.user if t.cap else None,
            needs_job=t.needs_job,
            chat=t.chat,
            page=t.page,
            mcp=t.mcp,
            settings=[FieldOut.of(f) for f in step_fields(t)],
            level=tool_level(t),
            grantable=can_grant(t),
        )


class ToolTryIn(RunInputs):
    """One real run of a tool from the Tools page: what an agent would get back."""


class ToolTryOut(BaseModel):
    outputs: dict[str, str]
    latency_ms: int
    remote: bool  # ran on the tools service (False: in-process, local dev)


class ToolHealthOut(BaseModel):
    """One tool's health from its counted outcomes (rule: ``core.tool_calls.health``).
    ``reason`` is set only when ``state`` is ``unavailable``. ``last_ok`` / ``last_fail``: start of
    the newest hourly window (last 24 h) with a counted success / failure, None if none."""

    state: State
    reason: Reason | None
    last_ok: datetime | None
    last_fail: datetime | None


class ToolsStatusOut(BaseModel):
    """``served`` None: tools run in-process (no service configured). ``tools``: by tool id."""

    remote: bool
    ok: bool
    served: list[str] | None
    latency_ms: int
    tools: dict[str, ToolHealthOut]
