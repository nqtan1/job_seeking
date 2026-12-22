"""Runs one helper version once: build the output schema, wrap the data, call the gateway.
Pure of HTTP and of SQL; the service gathers the context and the flow engine (H-03) reuses this."""

import re
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, create_model

from recruitai.ai.gateway import LLMGateway, Part, TextPart, generate_retrying_invalid
from recruitai.ai.prompts import helper
from recruitai.ai.text import fence
from recruitai.config import Settings
from recruitai.core import tools as registry
from recruitai.core.errors import AppError, ValidationFailed
from recruitai.core.http_fetch import UrlNotAllowed
from recruitai.core.step_events import Emitter, OnEvent
from recruitai.modules.agents.helpers.schemas import (
    EXTRA_INPUT,
    READ_PAGE,
    OutputSpec,
    VersionSpec,
)

MAX_TEXT = 20_000
MAX_PICKS = 2  # tool calls one run may make before answering
MAX_PAGES = 4  # pages it may open besides (ADR 0069), each counted by the daily cap
MAX_ARG = 500  # characters per tool input the model writes
MAX_TOOL_TEXT = 6_000  # characters of one tool's answer handed to the model
DETAIL_MAX = 300  # characters of a tool call's inputs or answer shown in the trace

# Runs one tool for this run's tenant (in-process or on the tools service): the caller binds it.
Use = Callable[[registry.Tool, dict[str, str]], Awaitable[dict[str, str]]]


class TextResult(BaseModel):
    text: Annotated[str, Field(max_length=MAX_TEXT)]


def output_model(spec: OutputSpec) -> type[BaseModel]:
    """One class per distinct spec, built once (a run must not rebuild it, and equal specs
    must give the same class)."""
    return _build(spec.model_dump_json())


@lru_cache(maxsize=512)
def _build(spec_json: str) -> type[BaseModel]:
    spec = OutputSpec.model_validate_json(spec_json)
    if spec.kind == "text":
        return TextResult
    fields: dict[str, Any] = {}
    for f in spec.fields:
        match f.type:
            case "text":
                t: Any = Annotated[str, Field(max_length=MAX_TEXT)]
            case "number":
                t = float
            case "boolean":
                t = bool
            case "list":
                t = Annotated[
                    list[Annotated[str, Field(max_length=2_000)]],
                    Field(max_length=50),
                ]
            case "choice":
                t = Literal[tuple(f.options)]
        fields[f.name] = (t, ...)
    return create_model("HelperResult", **fields)


def data_block(name: str, text: str) -> TextPart:
    return TextPart(f'<data name="{name}">\n{fence(text)}\n</data>')


def check_inputs(spec: VersionSpec, values: dict[str, str]) -> None:
    declared = {i.name for i in spec.inputs} | {EXTRA_INPUT}
    if extra := set(values) - declared:
        raise ValidationFailed(f"Unknown input: {min(extra)}.")
    for i in spec.inputs:
        if i.required and not values.get(i.name, "").strip():
            raise ValidationFailed(f"“{i.label}” is required.")


def clean(value: Any) -> Any:
    """Models can emit NUL, which Postgres JSONB rejects: drop it from every string."""
    if isinstance(value, str):
        return value.replace("\x00", "")
    if isinstance(value, list):
        return [clean(v) for v in value]
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    return value


@dataclass(frozen=True)
class Outcome:
    result: dict[str, Any]
    model: str
    latency_ms: int


def usable(spec: VersionSpec, settings: Settings, *, job: bool) -> list[registry.Tool]:
    """The helper's own tools a run may call by itself: tools-service reads with no daily cap, and
    the page reader (its cap is claimed by the gate, ADR 0069). Writes, other capped tools and
    outside tools stay steps of their own, with their ledger (ADR 0043)."""
    if not spec.run_tools:
        return []
    found = (registry.all().get(i) for i in spec.tools)
    return [
        t
        for t in found
        if t is not None
        and t.effect == "read"
        and ((t.mcp and t.cap is None) or t.id == READ_PAGE)
        and (t.flag is None or getattr(settings, t.flag))
        and (job or not t.needs_job)
    ]


class Arg(BaseModel):
    name: str
    value: str


class Pick(BaseModel):
    tool: str
    inputs: list[Arg] = Field(default_factory=list)


class Plan(BaseModel):
    calls: list[Pick] = Field(default_factory=list)


def _menu(tools: list[registry.Tool]) -> str:
    lines = []
    for t in tools:
        ins = ", ".join(
            f"{n} ({'required' if req else 'optional'})"
            for n, req in t.inputs
            if n != "start"
        )
        lines.append(
            f"- {t.id}: {t.description} Inputs {ins or 'none'}; gives back "
            f"{', '.join(t.outputs)}"
        )
    return "\n".join(lines)


@asynccontextmanager
async def _phase(emit: Emitter, kind: Literal["plan", "answer"]) -> AsyncIterator[None]:
    """running, then done or error (a safe code, never exception text) around one model call."""
    t = await emit(kind, "running")
    try:
        yield
    except Exception as exc:
        code = exc.code if isinstance(exc, AppError) else "step_failed"
        await emit(kind, "error", code=code, since=t)
        raise
    await emit(kind, "done", since=t)


def _detail(pairs: dict[str, str]) -> str:
    """A tool call's inputs or answer as one plain line for the trace, clipped (ADR 0045)."""
    line = registry.one_line(
        registry.visible(" · ".join(f"{k}: {v}" for k, v in pairs.items()))
    )
    return line if len(line) <= DETAIL_MAX else line[: DETAIL_MAX - 1] + "…"


_ADDRESS = re.compile(r"https://[^\s<>\[\]\"'`«»“”]+", re.IGNORECASE)


def _addresses(text: str) -> set[str]:
    """Every https address written in ``text``, with and without the punctuation that closes it."""
    found = set(_ADDRESS.findall(text))
    for url in list(found):
        while url.endswith(tuple(").,;:!?*_")):
            url = url[:-1]
            found.add(url)
    return found


async def _gather(
    llm: LLMGateway,
    spec: VersionSpec,
    parts: list[Part],
    tools: list[registry.Tool],
    use: Use,
    feature: str,
    emit: Emitter,
    picks: int,
    given: str,
) -> list[Part]:
    """One planning call picks up to ``picks`` of the helper's tools (and ``MAX_PAGES`` pages), then
    they run; their answers join the data as fenced blocks. A page is opened only when its address
    is in ``given``, which no model wrote: one steered by a hostile text cannot put data in an
    address of its own (ADR 0069). ponytail: one round, no tool reading another's
    answer; a real loop (converse) if helpers need chained lookups."""
    async with _phase(emit, "plan"):
        plan = await generate_retrying_invalid(
            llm,
            schema=Plan,
            system=helper.plan_prompt(
                spec.instructions,
                _menu(tools),
                picks,
                pages=MAX_PAGES if any(t.id == READ_PAGE for t in tools) else 0,
            ),
            parts=parts,
            feature=feature,
            model=spec.model_tier,
        )
    by_id = {t.id: t for t in tools}
    found: list[Part] = []
    offered = [(by_id[p.tool], p) for p in plan.calls if p.tool in by_id]
    pages = [o for o in offered if o[0].id == READ_PAGE][:MAX_PAGES]
    others = [o for o in offered if o[0].id != READ_PAGE][:picks]
    known = _addresses(given) if pages else set()
    for tool, pick in others + pages:  # a tool it was not offered is ignored
        names = {n for n, _ in tool.inputs}
        values = {a.name: a.value[:MAX_ARG] for a in pick.inputs if a.name in names}
        t = await emit("tool", "running", tool=tool.id, detail=_detail(values))
        page = {"url": values.get("url", "").strip()} if tool.id == READ_PAGE else {}
        try:
            if page and page["url"] not in known:
                raise UrlNotAllowed()
            out = page | await use(tool, values)
        except registry.ToolFailed as exc:
            await emit("tool", "error", tool=tool.id, code=exc.code, since=t)
            if page:  # said, or the answer would pass over a source nobody could open
                said = f"url: {page['url']}\nerror: this page could not be opened"
                found.append(data_block(f"tool {tool.id}", said))
            continue
        except (
            Exception
        ) as exc:  # a quota or outage stops the step: its row still closes
            code = exc.code if isinstance(exc, AppError) else "step_failed"
            await emit("tool", "error", tool=tool.id, code=code, since=t)
            raise
        html = out.pop(
            registry.SUGGESTIONS, None
        )  # for the user's eyes, not the model's
        await emit(
            "tool", "done", tool=tool.id, since=t, detail=_detail(out),
            search_suggestions_html=html,
        )  # fmt: skip
        text = "\n".join(f"{k}: {v}" for k, v in out.items())[:MAX_TOOL_TEXT]
        found.append(data_block(f"tool {tool.id}", text))
    return found


async def run(
    llm: LLMGateway,
    spec: VersionSpec,
    *,
    values: dict[str, str],
    context: dict[str, str],
    feature: str,
    tools: list[registry.Tool] | None = None,
    use: Use | None = None,
    on_event: OnEvent = None,
    picks: int = MAX_PICKS,
    given: str | None = None,
) -> Outcome:
    """``values`` are the declared inputs, ``context`` the attached sources (name → text), and the
    answers of the ``tools`` it chose to call through ``use`` (see ``usable``). Nothing else reaches
    a step (ADR 0031, no shared memory). ``on_event`` gets the step events (ADR 0045).
    ``given``: the text whose addresses it may open; none = ``values``, right only when a person
    typed them (a trial)."""
    check_inputs(spec, values)
    names = [i.name for i in spec.inputs]
    if EXTRA_INPUT not in names:
        names.append(
            EXTRA_INPUT
        )  # what other steps handed over beyond the declared inputs
    parts: list[Part] = [
        data_block(n, values[n]) for n in names if values.get(n, "").strip()
    ]
    parts += [data_block(name, text) for name, text in context.items()]
    started = time.monotonic()
    emit = Emitter(on_event)
    if tools and use:
        parts += await _gather(
            llm, spec, parts, tools, use, feature, emit, picks,
            given="\n".join(values.values()) if given is None else given,
        )  # fmt: skip
    parts.append(
        TextPart("Do the task in the owner instructions using the data above.")
    )
    async with _phase(emit, "answer"):
        out = await generate_retrying_invalid(
            llm,
            schema=output_model(spec.output),
            system=helper.system_prompt(spec.instructions, spec.role),
            parts=parts,
            feature=feature,
            model=spec.model_tier,
        )
    return Outcome(
        result=clean(out.model_dump(mode="json")),
        model=llm.model_name(spec.model_tier, feature),
        latency_ms=int((time.monotonic() - started) * 1000),
    )
