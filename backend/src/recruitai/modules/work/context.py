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
NOTES_CHARS = 4_000  # the agent's own working notes (ADR 0095)
DRAFT_CHARS = 4_000  # an answer sent back to be finished, as the next step sees it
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
    if plan.get("done") and step.state == "failed":  # held back: written, not delivered
        draft = swap(clip(plan.get("answer", ""), DRAFT_CHARS), short or {})
        note = f"{(step.result or {}).get('note', '')}\n".lstrip()
        body = f"{note}my answer was not delivered yet:\n{draft}"
    why = f"(my reasoning: {clip(plan['thought'], 300)})" if plan.get("thought") else ""
    return clip(f"{head}\n{why}\n{body}".strip(), STEP_CHARS)


def split_window(
    steps: Sequence[Any], short: dict[str, str] | None = None
) -> tuple[list[Any], list[Any]]:
    """(older steps, newest steps). All are shown in full while they fit ``WINDOW_CHARS``. Past it, the
    newest half-window stays and the others are condensed into one digest by the caller, never
    dropped: half, so this happens now and then, not at every step."""
    total = sum(len(step_line(s, short)) for s in steps)
    if total <= WINDOW_CHARS:
        return [], list(steps)
    kept = newest(
        list(steps),
        lambda s: len(step_line(s, short)),
        max_items=len(steps),
        max_chars=WINDOW_CHARS // 2,
    )
    return list(steps[: len(steps) - len(kept)]), kept


def skills_block(skills: Sequence[tuple[str, str]]) -> tuple[str, bool]:
    """(the skills as the prompt shows them, whether some are only named). Whole skills in order while
    they fit; the others by their name and first words, to be read with ``read_skill``: a skill cut in
    the middle would be followed wrongly."""
    shown, named, room = [], [], SKILLS_CHARS
    for name, text in skills:
        full = f"## {name}\n{text}"
        if len(full) <= room:
            shown.append(full)
            room -= len(full) + 2
        else:
            named.append(f"- {name}: {clip(' '.join(text.split()), 160)}")
    if named:
        shown.append("Read these with read_skill when they apply:\n" + "\n".join(named))
    return "\n\n".join(shown), bool(named)


def closing(n: int, left: int) -> str:
    """The last words of the prompt: the step's number and how much is left, so the agent paces itself
    and ends with an answer (ADR 0095). Last, because it changes at every step (prompt cache)."""
    if left <= 0:
        return (
            f"Step {n}, the last one: no tool can run any more. Write the answer now from what the steps "
            "found, and say plainly which part is missing or not checked."
        )
    room = "1 more step" if left == 1 else f"up to {left} more steps"
    hurry = " Finish what matters most, then answer." if left <= 3 else ""
    return f"Step {n}. After it you have {room}, the answer included.{hurry} Decide this step."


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
    part: str | None = None,
    notes: str = "",
    ask: str = "Decide the next step.",
) -> tuple[str, list[Part]]:
    """The system prompt and the parts for one planning call. ``messages`` are (role, text) oldest
    first; ``steps`` the session's earlier steps (rows with n, plan, tool_id, state, reason,
    result). ``skills`` (name, instructions) and ``lessons`` (newest first) come from
    ``agents.helpers.service.guidance``. ``papers``: names of the work's chosen papers and collections. The newest messages and steps that fit are kept; older
    ones are left out. ``notes``: the agent's own, from its last step or the work's last session.
    ``todo``: its list so far; ``part``: the task of an agent that does a part of it (``agents``). What
    stays the same comes first and what changes last, so the provider's prompt cache is hit."""
    system = SYSTEM + PART if part else SYSTEM
    said = [f"[{role}] {clip(text, ITEM_CHARS)}" for role, text in messages]
    said = newest(said, len, max_items=MESSAGES_MAX, max_chars=MESSAGES_CHARS)
    head = [
        _block("work", clip(title, 200)),
        _block("tools", _menu(tools) or "(no tools)"),
    ]
    if skills:
        head.append(_block("skills", skills_block(skills)[0]))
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
    mine = _block("my notes", clip(notes, NOTES_CHARS)) if notes else ""
    used = len(system) + sum(len(h) for h in head) + len(mine) + len(ask)
    room = max(CONTEXT_CHARS - used - 200, STEPS_MIN)
    done = newest(
        [step_line(s, short) for s in steps], len, max_items=len(steps), max_chars=room
    )
    head.append(_block("steps so far", "\n".join(done) or "(none yet)"))
    if mine:
        head.append(mine)
    parts: list[Part] = [TextPart(text) for text in head]
    # outside the budget above: the files must not push the steps out
    if files and files.block:
        parts += [*files.parts, TextPart(files.block)]
    return system, [*parts, TextPart(ask)]
