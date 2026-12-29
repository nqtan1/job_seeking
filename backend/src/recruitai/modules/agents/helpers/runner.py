"""Runs one helper version once: build the output schema, wrap the data, call the gateway.
Pure of HTTP and of SQL; the service gathers the context and the flow engine (H-03) reuses this."""

import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, create_model

from recruitai.ai.gateway import LLMGateway, Part, TextPart, generate_retrying_invalid
from recruitai.ai.prompts import helper
from recruitai.ai.text import addresses, fence, known_links
from recruitai.config import Settings
from recruitai.core import tools as registry
from recruitai.core.errors import (
    AiBlocked,
    AppError,
    NotFound,
    UpstreamUnavailable,
    ValidationFailed,
)
from recruitai.core.http_fetch import UrlNotAllowed
from recruitai.core.step_events import Emitter, OnEvent
from recruitai.modules.agents.helpers.schemas import (
    EXTRA_INPUT,
    READ_PAGE,
    OutputSpec,
    VersionSpec,
)

MAX_TEXT = 20_000
MAX_PICKS = 6  # tool calls one whole run may make before answering
MAX_ROUNDS = 3  # times it may choose again, having read the results (ADR 0095)
MAX_PAGES = 4  # pages it may open besides (ADR 0069), each counted by the daily cap
MAX_ARG = 500  # characters per tool input the model writes
MAX_TOOL_TEXT = 6_000  # characters of one tool's answer handed to the model
DETAIL_MAX = 300  # characters of a tool call's inputs or answer shown in the trace

# the model's or the input's fault: it reads why and goes on (not ``AiBlocked``)
_CALL_FAILURES = (registry.ToolFailed, NotFound, ValidationFailed, UpstreamUnavailable)

# for a run a person waits on inside one request: the chat's ask_agent, a trial
QUICK_ROUNDS, QUICK_PICKS = 1, 2

# Runs one tool for this run's tenant (in-process or on the tools service): the caller binds it.
Use = Callable[[registry.Tool, dict[str, str]], Awaitable[dict[str, str]]]


class TextResult(BaseModel):
    text: Annotated[
        str,
        Field(
            max_length=MAX_TEXT,
            description="The answer as Markdown, with a line break between paragraphs, before "
            "each heading and before each list item.",
        ),
    ]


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
    more: bool = False  # it must read these results before it can choose further calls


Call = tuple[registry.Tool, dict[str, str]]  # a tool and the inputs the model wrote


def _menu(tools: list[registry.Tool]) -> str:
    return "\n".join(map(registry.menu_line, tools))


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


def _choose(
    plan: Plan,
    by_id: dict[str, registry.Tool],
    ran: set[tuple[str, ...]],
    calls: int,
    pages: int,
) -> list[Call]:
    """The plan's calls that will run: offered tools only, never one already run with the same
    inputs, within what is left of the run's budget. ``ran`` is updated."""
    chosen: list[Call] = []
    opened: list[Call] = []
    for pick in plan.calls:
        if (tool := by_id.get(pick.tool)) is None:  # not offered: ignored
            continue
        names = {n for n, _ in tool.inputs}
        values = {a.name: a.value[:MAX_ARG] for a in pick.inputs if a.name in names}
        page = tool.id == READ_PAGE
        if page:
            values = {"url": values.get("url", "").strip()}
        key = (tool.id, *(f"{k}={v}" for k, v in sorted(values.items())))
        into = opened if page else chosen
        if key in ran or len(into) >= (pages if page else calls):
            continue
        ran.add(key)
        into.append((tool, values))
    return chosen + opened


async def _call(
    tool: registry.Tool,
    values: dict[str, str],
    use: Use,
    emit: Emitter,
    known: set[str],
) -> tuple[TextPart, bool]:
    """One tool call and its trace events: its answer (or why it failed) as a data block, and
    whether it worked. A page is opened only when its address is in ``known``."""
    t = await emit("tool", "running", tool=tool.id, detail=_detail(values))
    page = tool.id == READ_PAGE
    try:
        if page and values["url"] not in known:
            raise UrlNotAllowed()
        out = ({"url": values["url"]} if page else {}) | await use(tool, values)
    except Exception as exc:  # anything else stops the step: its row still closes
        code = exc.code if isinstance(exc, AppError) else "step_failed"
        await emit("tool", "error", tool=tool.id, code=code, since=t)
        if isinstance(exc, AiBlocked) or not isinstance(exc, _CALL_FAILURES):
            raise
        # said, or the answer would pass over a source nobody could open
        said = (
            f"url: {values['url']}\nerror: this page could not be opened ({code})"
            if page
            else f"inputs: {_detail(values)}\nerror: {code}: {exc.detail}"
        )
        return data_block(f"tool {tool.id}", said), False
    html = out.pop(registry.SUGGESTIONS, None)  # for the user's eyes, not the model's
    await emit(
        "tool", "done", tool=tool.id, since=t, detail=_detail(out),
        search_suggestions_html=html,
    )  # fmt: skip
    text = "\n".join(f"{k}: {v}" for k, v in out.items())[:MAX_TOOL_TEXT]
    return data_block(f"tool {tool.id}", text), True


async def _gather(
    llm: LLMGateway,
    spec: VersionSpec,
    parts: list[Part],
    tools: list[registry.Tool],
    use: Use,
    feature: str,
    emit: Emitter,
    picks: int,
    rounds: int,
    given: str,
) -> tuple[list[Part], list[Part]]:
    """Up to ``rounds`` planning calls, each reading the results before it, share one budget of
    ``picks`` calls and ``MAX_PAGES`` pages. Returns what the calls said, and which of those are
    failures. A page is opened only when its address is in ``given``, which no model wrote and no
    result extends: one steered by a hostile text cannot put data in an address of its own
    (ADR 0069)."""
    by_id = {t.id: t for t in tools}
    pages = MAX_PAGES if READ_PAGE in by_id else 0
    system = helper.plan_prompt(spec.instructions, _menu(tools), picks, pages=pages)
    known = addresses(given) if pages else set()
    found: list[Part] = []
    failed: list[Part] = []
    ran: set[tuple[str, ...]] = set()
    for n in range(1, rounds + 1):
        if picks <= 0 and pages <= 0:
            break
        left = TextPart(helper.plan_budget(n, rounds, picks, pages))
        async with _phase(emit, "plan"):
            plan = await generate_retrying_invalid(
                llm,
                schema=Plan,
                system=system,  # the same each round, and new results come last: cached
                parts=[*parts, *found, left],
                feature=feature,
                model=spec.model_tier,
            )
        todo = _choose(plan, by_id, ran, picks, pages)
        for tool, values in todo:
            part, ok = await _call(tool, values, use, emit, known)
            found.append(part)
            if not ok:
                failed.append(part)
        opened = sum(t.id == READ_PAGE for t, _ in todo)
        picks, pages = picks - (len(todo) - opened), pages - opened
        if not plan.more or not todo:
            break
    return found, failed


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
    rounds: int = MAX_ROUNDS,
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
    failed: list[Part] = []
    if tools and use:
        found, failed = await _gather(
            llm, spec, parts, tools, use, feature, emit, picks, rounds,
            given="\n".join(values.values()) if given is None else given,
        )  # fmt: skip
        parts += found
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
    result = clean(out.model_dump(mode="json"))
    if isinstance(
        result.get("text"), str
    ):  # a link the agent was never given is made up
        # a failed call echoes what the model wrote: it gives no link
        shown = [p.text for p in parts if isinstance(p, TextPart) and p not in failed]
        result["text"] = known_links(result["text"], *shown, spec.instructions)
    return Outcome(
        result=result,
        model=llm.model_name(spec.model_tier, feature),
        latency_ms=int((time.monotonic() - started) * 1000),
    )
