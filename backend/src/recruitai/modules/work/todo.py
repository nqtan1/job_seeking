"""The to-do list of a work session. The model writes only the items it adds or changes; code keeps
the list: an item is never lost because the model left it out, and a session does not end while one is
open (``loop``). The whole list is stored with each step's plan, so the newest step that has one holds
the current list. Pure."""

from collections.abc import Sequence
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from recruitai.ai.text import without_addresses
from recruitai.core.tools import one_line, visible

MAX_ITEMS = 10
TEXT_CHARS = 160
NOTE_CHARS = 300
CHECK = "check_todo"  # the step that sends an unfinished session back to its list
STILL_OPEN = "todo_open"

State = Literal["todo", "doing", "done", "skipped"]


class TodoItem(BaseModel):
    n: int = Field(0, description="The item's number in the list; 0 for a new item.")
    text: str = Field("", description="What will be known once it is done.")
    state: State = "todo"
    note: str = Field("", description="What was found, or why it was skipped.")

    @field_validator("text", "note")
    @classmethod
    def _one_line(cls, value: str, info: Any) -> str:
        """Shortened, never refused: a long note must not cost another model call. No address: the
        links belong in the answer, where they are checked."""
        cap = TEXT_CHARS if info.field_name == "text" else NOTE_CHARS
        return without_addresses(one_line(visible(value)))[:cap].strip()


def merge(items: Sequence[TodoItem], changes: Sequence[TodoItem]) -> list[TodoItem]:
    """The list after the model's ``changes``: a known number updates that item (words left empty stay
    as they were), any other is a new item at the end. What it did not mention stays."""
    out = {i.n: i for i in items}
    for c in changes:
        if old := out.get(c.n):
            text, note = c.text or old.text, c.note or old.note
            out[c.n] = c.model_copy(update={"text": text, "note": note})
        elif c.text and len(out) < MAX_ITEMS:
            n = len(out) + 1
            out[n] = c.model_copy(update={"n": n})
    return list(out.values())


def current(steps: Sequence[Any]) -> list[TodoItem]:
    """The list as the newest step that has one left it."""
    for step in reversed(steps):
        if found := (step.plan or {}).get("todo"):
            return [TodoItem.model_validate(i) for i in found]
    return []


def still_open(items: Sequence[TodoItem]) -> list[TodoItem]:
    return [i for i in items if i.state in ("todo", "doing")]


def lines(items: Sequence[TodoItem]) -> str:
    """The list as the model reads it."""
    return "\n".join(
        f"{i.n}. [{i.state}] {i.text}{f' (note: {i.note})' if i.note else ''}"
        for i in items
    )
