"""The tool registry (ADR 0039): the one place that says what each tool is.

A tool is a row here (what it takes, what it gives back, what it costs, which rules apply) plus the
handler its module registers with it. Flows, agents and the web read this registry, so adding a tool
cannot leave one of them behind. Each module registers its own tools at import time. No dependency
on any feature module."""

import unicodedata
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal, NamedTuple
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.text import fence
from recruitai.core.errors import AppError

# outside = leaves the app (e-mail, message)
Effect = Literal["read", "write", "outside"]
Ports = tuple[tuple[str, bool], ...]  # (input name, required)


@dataclass(frozen=True)
class Call:
    """What a tool's handler gets, whoever calls it (a flow step, an agent in chat). Values are the
    tool's inputs as text; the answer is its outputs as text."""

    db: AsyncSession
    llm: Any  # ai.gateway.LLMGateway (core does not import ai)
    org_id: UUID
    user_id: UUID | None
    job_id: UUID | None  # the job the run or the chat is about, if any
    values: dict[str, str]
    # ids a tool should stay inside (a work's papers); empty = no limit. Opaque to core.
    scope: tuple[str, ...] = field(default=(), kw_only=True)

    def get(self, name: str, default: str = "") -> str:
        return self.values.get(name, default)


# takes a Call (or a flow step's Ctx, a Call)
Handler = Callable[[Any], Awaitable[dict[str, str]]]

# An extra key of a grounded tool's answer: Google's Search Suggestion markup (grounding terms: shown
# with the answer, unmodified, in a sandboxed frame). For display only: never handed to a model or
# to another step (not a declared output), never logged.
SUGGESTIONS = "search_suggestions_html"


def one_line(value: str | None) -> str:
    """Text a tool hands on in one line (titles, names, places)."""
    return " ".join((value or "").split())


def visible(text: str) -> str:
    """Without control characters (newlines kept; NUL breaks JSONB) or format ones (zero-width,
    bidi overrides): what is stored or shown on a card is exactly what the user reads (PA-11)."""
    return "".join(
        c for c in text if c == "\n" or unicodedata.category(c) not in ("Cc", "Cf")
    )


class ToolFailed(AppError):
    """A tool could not finish: fixed codes, never exception text."""

    status_code = 502
    code = "tool_failed"
    default_detail = "This step could not finish."


class NoJob(ToolFailed):
    code = "no_job"
    default_detail = "This step needs a job: pick one when you run it."


class Cap(NamedTuple):
    """Daily limits of a tool with an outside effect. ``once``: a resumed step does not repeat it."""

    user: int  # per user per day
    everyone: int | None = None  # all users together per day
    once: bool = True  # False: repeatable (counted, but a resumed step just runs again)


@dataclass(frozen=True)
class Field:
    """One setting a person can edit on a tool. ``label_key`` is an i18n key, never text."""

    key: str
    kind: Literal["text", "number", "switch", "choice", "secret", "list"]
    label_key: str
    required: bool = False
    choices: tuple[str, ...] = ()
    min: int | None = None
    max: int | None = None


@dataclass(frozen=True)
class Tool:
    id: str  # stored in flow graphs: never rename one
    pack: str  # "career" | "web" | "messages" | "core"
    inputs: Ports
    outputs: tuple[str, ...]
    # what a model reads to choose it: what it does, when to use it and when not, what comes back
    description: str = ""
    # what to put in each input, with an example where the form matters (name -> text)
    hints: Mapping[str, str] = field(default_factory=dict, hash=False)
    effect: Effect = "read"
    cap: Cap | None = None  # None: no outside effect worth a ledger row
    ai_uses: int = 0  # model calls one step can make (the daily AI quota)
    needs_job: bool = False  # the run must be given a job
    starts_runs: bool = False  # starts other runs: allowed one level deep only
    pauses: bool = False  # parks the run until it is woken (the engine owns this state)
    chat: bool = False  # an agent may call it in chat
    # an outside effect on the person's own account only, reaching nobody else by itself: the
    # Assistant may propose it, on a card the person confirms (ADR 0076)
    own_account: bool = False
    chat_only: bool = False  # acts on flows or memory itself: never a flow step
    flow_only: bool = False  # needs a flow run's effect ledger: not for sessions yet
    page: str | None = None  # web route of its own screen
    # its output is text written by outsiders (web pages, search results)
    untrusted: bool = False
    # name of the Settings bool that switches its pack on; None: always on
    flag: str | None = None
    # served by the tools service over MCP (ADR 0043); its handler needs only a plain Call
    mcp: bool = False
    # names of the Settings that must be set for it to work (the Tools page says "not configured")
    needs: tuple[str, ...] = ()
    # the argument that names where an outside effect goes ("to", "chat"): a standing permission
    # matches on it (ADR 0054). Every outside tool sets it.
    target: str | None = None
    # the person-editable settings of the tool; served by ``/tools/{id}/settings``
    settings: tuple["Field", ...] = ()


def in_chat(tool: Tool) -> bool:
    """May the chat know this tool? What reaches other people (e-mail, messages) never (ADR 0042)."""
    return tool.own_account or (tool.chat and tool.effect != "outside")


def menu_line(tool: Tool) -> str:
    """The tool as one entry of a menu written in a prompt ("start" only links flow steps)."""
    lines = [f"- {tool.id}: {tool.description} Gives back: {', '.join(tool.outputs)}."]
    for name, required in tool.inputs:
        if name != "start":
            need = "required" if required else "optional"
            hint = tool.hints.get(name)
            lines.append(f"    {name} ({need})" + (f": {hint}" if hint else ""))
    return "\n".join(lines)


_TOOLS: dict[str, Tool] = {}
_HANDLERS: dict[str, Handler] = {}


def register(tool: Tool, handler: Handler | None) -> None:
    """At import time. ``handler`` None: the engine runs it itself (for_each, wait)."""
    if extra := set(tool.hints) - {n for n, _ in tool.inputs}:
        raise RuntimeError(f"tool {tool.id} describes no input of its own: {extra}")
    if tool.id in _TOOLS:
        raise RuntimeError(f"tool {tool.id} is registered twice")
    _TOOLS[tool.id] = tool
    if handler is not None:
        _HANDLERS[tool.id] = handler


def get(id: str) -> Tool:
    return _TOOLS[id]


def all() -> dict[str, Tool]:
    return dict(_TOOLS)


def handler(id: str) -> Handler:
    """KeyError for a tool the engine runs itself, or no tool at all."""
    return _HANDLERS[id]


def has_handler(id: str) -> bool:
    return id in _HANDLERS


# A helper's context sources (ADR 0031: "profile", "job", "fit") as raw data, read by the module
# that owns it, so agents imports no feature module. None: nothing stored yet.
Reader = Callable[[Call], Awaitable[dict[str, Any] | None]]
_READERS: dict[str, Reader] = {}


def register_reader(source: str, reader: Reader) -> None:
    if source in _READERS:
        raise RuntimeError(f"reader {source} is registered twice")
    _READERS[source] = reader


async def read(source: str, call: Call) -> dict[str, Any] | None:
    """None too when no module registered ``source`` (its pack is not loaded)."""
    reader = _READERS.get(source)
    return None if reader is None else await reader(call)


async def about(
    db: AsyncSession, org_id: UUID, cap: int, counts: dict[str, Any] | None = None
) -> str:
    """What the user asked the assistant to keep (memory) and where their search stands (situation),
    as fenced prompt blocks, read through the readers so no caller imports those modules (ADR 0042).
    Memory is cut at ``cap`` (it all fits); situation is capped and flagged by its reader. ``counts``
    (chat's prompt report) gets chars + truncated per source."""
    call = Call(db, None, org_id, None, None, {})
    out = ""
    for source, tag in (("memory", "known_facts"), ("situation", "where_they_stand")):
        data = await read(source, call) or {}
        full = data.get("text", "")
        about = full[:cap]
        if counts is not None:
            cut = len(full) > cap or bool(data.get("truncated"))
            counts[source] = {"chars": len(about), "truncated": cut} if about else None
        if about:
            out += f"\n<{tag}>\n{fence(about)}\n</{tag}>\n"
    return out


# Tools that belong to one org (a person's own MCP servers), known by an id prefix. The module
# that owns them registers how to list an org's usable ones and how to run one, so ``tool_calls``
# can gate and run them like any tool (core imports no module).
OrgLister = Callable[[AsyncSession, UUID], Awaitable[list[Tool]]]
OrgRunner = Callable[[Call, Tool], Awaitable[dict[str, str]]]
_ORG_TOOLS: dict[str, tuple[OrgLister, OrgRunner]] = {}


def register_org_tools(prefix: str, lister: OrgLister, runner: OrgRunner) -> None:
    if prefix in _ORG_TOOLS:
        raise RuntimeError(f"org tools {prefix} are registered twice")
    _ORG_TOOLS[prefix] = (lister, runner)


def org_prefix(id: str) -> str | None:
    return next((p for p in _ORG_TOOLS if id.startswith(p)), None)


async def org_tools(db: AsyncSession, org_id: UUID) -> list[Tool]:
    """Every usable org tool of this org (an agent's menu adds these to the registry's)."""
    return [t for lister, _ in _ORG_TOOLS.values() for t in await lister(db, org_id)]


async def org_tool(db: AsyncSession, org_id: UUID, id: str) -> Tool | None:
    """The org's own usable tool with this id, or None (unknown, another org's, not approved)."""
    prefix = org_prefix(id)
    if prefix is None:
        return None
    return next(
        (t for t in await _ORG_TOOLS[prefix][0](db, org_id) if t.id == id), None
    )


async def run_org_tool(call: Call, tool: Tool) -> dict[str, str]:
    prefix = org_prefix(tool.id)
    if prefix is None:
        raise KeyError(tool.id)
    return await _ORG_TOOLS[prefix][1](call, tool)
