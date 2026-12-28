"""Splitting a work: the session's agent hands independent items of its to-do list to up to three
agents that work at the same time, each in a session of its own (``sessions.parent_id``) with a
context of its own, and gets their short reports back as the result of its step. They only read: what
writes, sends or needs the person stays with the agent the person talks to. They spend from the same
budget: each gets a share of what is left. Pure; ``loop`` runs it."""

from collections.abc import Mapping, Sequence
from typing import Any

from recruitai.ai.text import addresses, restore, short_addresses, swap
from recruitai.core.tools import Tool, one_line, visible

MOST = 3  # at the same time
SPLITS = 2  # per session
KEPT = 3  # model calls the first agent keeps: to read the reports, check one thing and answer
LEAST = 4  # model calls below which an agent can do nothing useful
LONGEST = 10
KEPT_MINUTES = 3  # they stop earlier, so there is time left for the answer
TITLE_CHARS = 120
REPORT_CHARS = 2_100  # of one report, its long addresses not counted (``context.STEP_CHARS`` holds 3)
PARTS = tuple(f"part_{i}" for i in range(1, MOST + 1))
LOST = "parts_failed"

SPLIT = Tool(
    id="split_work", pack="core",
    inputs=tuple((name, i < 2) for i, name in enumerate(PARTS)),
    outputs=("reports", "sources"),
    description="Hand 2 or 3 items of the to-do list to agents that work on them at the same time, "
    "each with its own searches and page reads, and get their reports back. Use it when the items do "
    "not depend on each other and each needs several steps. Not for one fact, nor for an item that "
    "needs another one's result.",
    hints={
        "part_1": "The whole task of one agent, understandable on its own: it sees the person's "
        "last message and this, nothing else. Say what to find, with the place, the period and the "
        "constraints that count, the addresses it should start from, and what the report must "
        "hold. Never the person's name or contact details.",
    },
)  # fmt: skip


def tasks(values: Mapping[str, str]) -> list[str]:
    """The tasks given, each once."""
    given = (visible(values.get(name, "")).strip() for name in PARTS)
    return list(dict.fromkeys(t for t in given if t))


def title(task: str) -> str:
    """A task as its line on the screen."""
    line = one_line(task)
    return line if len(line) <= TITLE_CHARS else line[: TITLE_CHARS - 2].rstrip() + " …"


def share(calls_left: int, agents: int) -> int:
    """The model calls each agent may make; 0 when there is not enough for all of them."""
    each = min((calls_left - KEPT) // agents, LONGEST)
    return each if each >= LEAST else 0


def reports(done: Sequence[tuple[str, str | None, str]]) -> dict[str, str]:
    """The result of the step that split the work, from each agent's (task, report, its sources'
    lines); a report of None: it did not finish. The sources are those a report cites."""
    out: dict[str, str] = {}
    cited: dict[str, None] = {}
    for n, (task, report, sources) in enumerate(done, 1):
        short = short_addresses(sources)
        text = "Not finished: nothing came back."
        if report is not None:
            text = swap(report, short)
            if len(text) > REPORT_CHARS:
                # between two words: half an address would be another one
                text = text[: REPORT_CHARS - 2].rsplit(None, 1)[0] + " …"
            text = restore(text, short)
            used = addresses(text)
            for line in sources.splitlines():
                if line.rpartition(": ")[2] in used:
                    cited[line] = None
        out[f"part_{n}"] = f"{title(task)}\n{text}"
    if cited:
        out["sources"] = "\n".join(cited)
    return out


def progress(rows: Sequence[Any]) -> list[dict[str, Any]]:
    """The agents as the screen shows them: rows of (session, its newest step)."""
    return [
        {
            "id": str(s.id),
            "title": title(s.part or ""),
            "state": s.status,
            "tool_id": step.tool_id if step else None,
            "steps": step.n if step else 0,
        }
        for s, step in rows
    ]
