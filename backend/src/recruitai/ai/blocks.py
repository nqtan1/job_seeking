"""The answer blocks (ADR 0086): what the model may write in an answer beside Markdown, and the same
as plain Markdown for a place that does not draw them (a PDF, a Word file)."""

import json
import re
from typing import Any

# added to the prompts whose answer is drawn on screen (the chat, a Work's answer)
GUIDE = """
# How your answer is shown
The app draws a few blocks. Use one only when it makes the answer quicker to understand; most
answers need none, and a short answer never does.
- The choice or the figure they asked for, when more explanation follows it. First, once, two lines at most:
```verdict
Choose Go: you can ship a service in two weeks.
```
- Steps they will carry out: a list of `- [ ] ` lines, each an action of its own (they can add it to their list).
- Things compared on the same points: a table, short cells, at most 5 columns.
- At least 3 figures that show a trend or a gap, all from a source or worked out by you:
```chart
{"type": "bar", "title": "Rent per month", "unit": "€", "labels": ["Lyon", "Paris", "Lille"], "series": [{"name": "2026", "values": [780, 1240, 690]}]}
```
  "type" is bar (gaps) or line (over time); one value per label.
- Products or places found with a tool, each with the link the tool gave, never another:
```offers
[{"title": "Keychron K2", "shop": "Keychron", "price": "65.49 EUR", "url": "https://...", "note": "shipping not included"}]
```
Marks, right after the claim they are about: [1] = source number 1; [=] = you worked it out; [?] = you could not
check it. Mark the claims that matter, not every sentence. Never explain the blocks or the marks, and
never put a block inside another or in a file you make.
"""

_FENCE = re.compile(
    r"^```(verdict|chart|offers)[ \t]*\n(.*?)^```[ \t]*$", re.MULTILINE | re.DOTALL
)
_MARK = re.compile(r"[ \t]*\[(?:\?|=)\]")


def _cell(value: Any) -> str:
    return " ".join(str(value).split()).replace("|", "/")


def _table(rows: list[list[Any]]) -> str:
    lines = ["| " + " | ".join(map(_cell, r)) + " |" for r in rows]
    return "\n".join([lines[0], "|" + " --- |" * len(rows[0]), *lines[1:]])


def _drawn(m: re.Match[str]) -> str:
    kind, body = m[1], m[2].strip()
    if kind == "verdict":
        return f"**{' '.join(body.split())}**"
    try:
        data = json.loads(body)
        if kind == "chart":
            series, unit = data["series"], data.get("unit") or ""
            head = ["", *(s["name"] for s in series)]
            rows = [
                [label, *(f"{s['values'][i]} {unit}".strip() for s in series)]
                for i, label in enumerate(data["labels"])
            ]
            return f"**{_cell(data['title'])}**\n\n{_table([head, *rows])}"
        return "\n".join(
            f"- [{_cell(o['title'])}]({o['url']}), {_cell(o.get('shop') or '')}: {_cell(o.get('price') or '')}"
            for o in data
        )
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        return body


def plain(text: str) -> str:
    """``text`` with its blocks as ordinary Markdown and without the screen's marks."""
    return _MARK.sub("", _FENCE.sub(_drawn, text))
