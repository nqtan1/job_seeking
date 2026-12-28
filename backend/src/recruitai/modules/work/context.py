"""What one step of a session shows the model, bounded (the files of the work have their own budget,
``coach.files.view``). Pure:
the loop reads the rows, this only arranges them. Everything but the fixed system prompt is data,
fenced (ARCHITECTURE.md §4.5)."""

from collections.abc import Sequence
from typing import Any

from recruitai.ai.gateway import Part, TextPart
from recruitai.ai.prompts.session import PART, SYSTEM
from recruitai.ai.text import compact_json, fence, newest, swap
from recruitai.core.tools import Tool, menu_line
from recruitai.modules.coach.files import View

CONTEXT_CHARS = 90_000  # the whole prompt, system included
TOOLS_CHARS = 14_000
MESSAGES_CHARS = 8_000
MESSAGES_MAX = 12
ITEM_CHARS = 3_000  # one message never takes more
STEP_CHARS = (
    14_000  # one step line: its reasoning, its inputs and its (condensed) result
)
RESULT_CHARS = (
    6_000  # one tool answer stored on its step (longer ones are condensed, not cut)
)
WINDOW_CHARS = 42_000  # the newest steps kept in full; older ones become a digest
DIGEST_CHARS = (
    10_000  # what the older steps are condensed to (only when they are longer)
)
STEPS_MIN = 4_000  # the session always sees at least this much of its own steps
ABOUT_CHARS = 4_000  # memory + situation read by a session
SKILLS_CHARS = 12_000  # 5 skills read per step, up to 6,000 characters each (ADR 0062)
LESSONS_CHARS = 2_000
PAPERS_CHARS = 2_000  # up to 20 titles of 200 characters
TODO_CHARS = 5_000  # 10 items with their notes (``todo.TodoItem``)


def clip(text: str, cap: int) -> str:
    return text if len(text) <= cap else text[: cap - 2].rstrip() + " …"


def _block(name: str, text: str) -> str:
    return f'<data name="{name}">\n{fence(text)}\n</data>'


def _menu(tools: Sequence[Tool]) -> str:
    return clip("\n".join(map(menu_line, tools)), TOOLS_CHARS)


def step_line(step: Any, short: dict[str, str] | None = None) -> str:
    """``short``: stand-ins for long addresses (``ai.text.short_addresses``)."""
    plan = step.plan or {}
    inputs = {a["name"]: a["value"] for a in plan.get("inputs", [])}
    head = (
        f"{step.n}. {step.tool_id or 'answer'} {compact_json(inputs)} -> {step.state}"
    )
    if step.reason and step.reason != "ok":
        head += f" ({step.reason})"
    body = swap(compact_json(step.result), short or {}) if step.result else ""
    why = f"(my reasoning: {clip(plan['thought'], 300)})" if plan.get("thought") else ""
    return clip(f"{head}\n{why}\n{body}".strip(), STEP_CHARS)


def split_window(
    steps: Sequence[Any], short: dict[str, str] | None = None
) -> tuple[list[Any], list[Any]]:
    """(older steps, newest steps): the newest that fit ``WINDOW_CHARS`` are shown in full, the
    others are condensed into one digest by the caller (``ai.compress.fit``), never dropped."""
    kept = newest(
        list(steps),
        lambda s: len(step_line(s, short)),
        max_items=len(steps),
        max_chars=WINDOW_CHARS,
    )
    return list(steps[: len(steps) - len(kept)]), kept


def build_context(
    *,
    title: str,
    messages: Sequence[tuple[str, str]],
    steps: Sequence[Any],
    tools: Sequence[Tool],
    skills: Sequence[tuple[str, str]] = (),
    lessons: Sequence[str] = (),
    papers: Sequence[str] = (),
    about: str = "",
    digest: str = "",
    files: View | None = None,
    short: dict[str, str] | None = None,
    todo: str = "",
    left: int | None = None,
    part: str | None = None,
) -> tuple[str, list[Part]]:
    """The system prompt and the parts for one planning call. ``messages`` are (role, text) oldest
    first; ``steps`` the session's earlier steps (rows with n, plan, tool_id, state, reason,
    result). ``skills`` (name, instructions) and ``lessons`` (newest first) come from
    ``agents.helpers.service.guidance``. ``papers``: names of the work's chosen papers and collections. The newest messages and steps that fit are kept; older
    ones are left out. ``todo``: its list so far; ``left``: the steps it may still run, this one
    included; ``part``: the task of an agent that does a part of it (``agents``)."""
    system = SYSTEM + PART if part else SYSTEM
    said = [f"[{role}] {clip(text, ITEM_CHARS)}" for role, text in messages]
    said = newest(said, len, max_items=MESSAGES_MAX, max_chars=MESSAGES_CHARS)
    head = [
        _block("work", clip(title, 200)),
        _block("tools", _menu(tools) or "(no tools)"),
    ]
    if skills:
        how = "\n\n".join(f"## {name}\n{text}" for name, text in skills)
        head.append(_block("skills", clip(how, SKILLS_CHARS)))
    if lessons:
        learnt = "\n".join(f"- {clip(text, 500)}" for text in lessons)
        head.append(_block("lessons", clip(learnt, LESSONS_CHARS)))
    if papers:
        listed = "\n".join(f"- {clip(' '.join(t.split()), 200)}" for t in papers)
        head.append(
            _block(
                "papers and collections (knowledge_search looks only in these)",
                clip(listed, PAPERS_CHARS),
            )
        )
    if about:  # memory + situation, already fenced inside their own tags
        head.append(about.strip())
    head.append(_block("messages", "\n".join(said) or "(no messages)"))
    if part:
        head.append(_block("your part", part))
    if todo:
        head.append(_block("todo", clip(todo, TODO_CHARS)))
    if (
        digest
    ):  # the steps before the newest ones, condensed: facts, figures and sources kept
        head.append(_block("earlier steps (condensed)", digest))
    room = max(CONTEXT_CHARS - len(system) - sum(len(h) for h in head) - 200, STEPS_MIN)
    done = newest(
        [step_line(s, short) for s in steps], len, max_items=len(steps), max_chars=room
    )
    head.append(_block("steps so far", "\n".join(done) or "(none yet)"))
    parts: list[Part] = [TextPart(text) for text in head]
    # outside the budget above: the files must not push the steps out
    if files and files.block:
        parts += [*files.parts, TextPart(files.block)]
    ask = "Decide the next step."
    if left is not None:
        ask += (
            " This is the last one you have: answer now with what you found, and say what is missing."
            if left < 2
            else f" You have {left} left, this one included; keep the last for the answer."
        )
    return system, [*parts, TextPart(ask)]
