"""The second look at a researched answer. The first complete answer of a session that read several
sources is sent back once, with what code can see (figures no step holds) and what a demanding reader
would ask. The model corrects it, or looks up what is missing first. The draft is kept: when the
session cannot go on, it is the answer (``loop.stop``). Pure."""

import re
from collections.abc import Iterable, Sequence
from typing import Any

CHECK = "check_answer"  # the step that holds the draft
SOURCES = 3  # fewer reads than this: a simple request, answered at once
_READS = {"web_search": 1, "read_page": 1, "research_report": 2, "split_work": 3}
DRAFT_CHARS = 9_000  # of the draft shown to the model again
SHOWN = 12  # figures listed at most

_NUMBER = re.compile(
    r"(?<![\w.,])\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+(?:[.,]\d{1,2})?(?![\d])"
    r"|(?<![\w.,])\d+(?:[.,]\d+)?(?![\d])"
)
_SEP = re.compile(r"[ \u00a0\u202f.,]")
_ADDRESS = re.compile(r"https?://\S+")
# "bn", "tỷ", "k€": a source may write the same figure in another unit
_UNITS = (1.0, 1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9)

# what the model is told with its draft
_OPEN = """Not sent yet. Read your draft as an expert who doubts it, then answer again with the whole
improved answer (never a comment on the draft)."""
_FIGURES = """- In no step result: {}. For each: copy it as its source gives it, show the calculation and
mark it [=], say it was read in a picture they sent, or take it out."""
_ASK = """- Does it answer the question they asked, in its first lines, and say whether what they believed holds?
- Is each cause shown to be one (its date, a mechanism, a comparison), the deepest apart from the last
trigger? Is a likely rival explanation missing?
- Which one missing fact could change the conclusion? If a search can settle it and you have steps left,
do that first.
- Do the figures agree with each other, with their period and unit? Work the ratios out again.
- Is anything filler, repeated or true of any case? Cut it. Is what you deduced, and what you could not
check, said as such?"""


def _readings(token: str) -> list[tuple[float, float]]:
    """(value, half of its last digit's worth) for each way to read a written number: "2.353" is
    2353 in Vietnamese or French and 2.353 in English."""
    parts = _SEP.split(token)
    out = []
    if len(parts) > 1 and all(len(p) == 3 for p in parts[1:]):
        out.append((float("".join(parts)), 0.5))
    if len(parts) > 1 and token[-len(parts[-1]) - 1] in ".,":
        whole, last = "".join(parts[:-1]), parts[-1]
        if len(parts) == 2 or len(last) < 3:
            out.append((float(f"{whole}.{last}"), 0.5 * 10 ** -len(last)))
    return out or [(float("".join(parts)), 0.5)]


def _telling(token: str) -> bool:
    """A figure precise enough to have come from somewhere: three digits that count, not a year."""
    digits = _SEP.sub("", token)
    return len(digits.strip("0")) >= 3 and not re.fullmatch(r"(19|20)\d\d", token)


def unsourced(answer: str, seen: Iterable[str]) -> list[str]:
    """The figures of ``answer`` that nothing in ``seen`` holds, rounded or in another unit
    included, and that it does not mark as worked out (``[=]``)."""
    known = sorted(
        {
            v
            for text in seen
            for t in _NUMBER.findall(_ADDRESS.sub(" ", text))
            for v, _ in _readings(t)
        }
    )
    out: dict[str, None] = {}
    text = _ADDRESS.sub(" ", answer)
    for m in _NUMBER.finditer(text):
        if not _telling(m[0]) or re.match(r"[^\n.;|]{0,40}\[=\]", text[m.end() :]):
            continue
        if not any(
            abs(k * unit - value) <= half * 1.001
            for value, half in _readings(m[0])
            for unit in _UNITS
            for k in known
        ):
            out[m[0]] = None
    return list(out)[:SHOWN]


def due(steps: Sequence[Any]) -> bool:
    """Whether an answer that rests on ``steps`` gets its second look: a researched one, once."""
    if any(s.tool_id == CHECK for s in steps):
        return False
    return sum(_READS.get(s.tool_id, 0) for s in steps if s.state == "ok") >= SOURCES


def note(answer: str, seen: Iterable[str]) -> dict[str, str]:
    """The check step's result, as the model reads it."""
    figures = unsourced(answer, seen)
    lines = [_OPEN, *([_FIGURES.format("; ".join(figures))] if figures else []), _ASK]
    return {"note": "\n".join(lines), "draft": answer[:DRAFT_CHARS]}
