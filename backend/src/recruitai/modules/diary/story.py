"""The one model call's prompt, and the pure code check of its answer (ADR 0077 point 4): every
line cites facts, and code drops a line that does not. No database, no model call here."""

import re
from collections.abc import Sequence
from datetime import date
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from recruitai.ai.prompts.diary import MESSAGE
from recruitai.ai.text import compact_json
from recruitai.core.tools import one_line, visible
from recruitai.modules.diary import schemas as s

PROMPT_TITLE_MAX = 120
LINE_MAX = 400
MAX_LINES = 8
MAX_IDEAS = 5
_LINK = re.compile(r"(?:\b[a-z][a-z0-9+.-]*://|\bwww\.)\S+", re.IGNORECASE)
_NUMBER = re.compile(r"\d+")
# an address or a site, even bare: a title could make the app advise writing to someone
_CONTACT = re.compile(r"\S+@\S+|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b", re.IGNORECASE)


class DraftLine(BaseModel):
    text: str
    facts: list[str] = Field(default_factory=list, description="Ids, e.g. f1.")


class DiaryDraft(BaseModel):
    summary: list[DraftLine]
    highlights: list[DraftLine] = Field(default_factory=list)
    open: list[DraftLine] = Field(default_factory=list)
    ideas: list[str] = Field(default_factory=list)


def short_ids(facts: Sequence[s.DiaryFact]) -> dict[str, s.DiaryFact]:
    return {f"f{n}": fact for n, fact in enumerate(facts, 1)}


def _fenced(data: object) -> str:
    """JSON with no ``<``: a title cannot close the markers around it."""
    return compact_json(data).replace("<", "\\u003c")


def message(
    facts: s.Facts,
    *,
    period: s.Period,
    first: date,
    last: date,
    tz: ZoneInfo,
    earlier: Sequence[str],
) -> str:
    listed = "\n".join(
        _fenced(
            {
                "id": key,
                "kind": f.kind,
                "state": f.state,
                "title": f.title[:PROMPT_TITLE_MAX],
                "detail": f.detail,
                "at": f"{f.at.astimezone(tz):%Y-%m-%d %H:%M}",
            }
        )
        for key, f in short_ids(facts.facts).items()
    )
    return MESSAGE.format(
        period=period,
        first=first,
        last=last,
        counts=_fenced(facts.counts),
        facts=listed,
        earlier="\n".join(_fenced(text) for text in earlier),
    )


def _plain(text: str) -> str:
    return _LINK.sub("…", one_line(visible(text)))[:LINE_MAX]


def _numbers(text: str) -> set[int]:
    return {int(n) for n in _NUMBER.findall(text)}


def _backed(fact: s.DiaryFact, tz: ZoneInfo) -> set[int]:
    at = fact.at.astimezone(tz)
    return _numbers(f"{fact.title} {fact.detail or ''}") | {
        at.year,
        at.month,
        at.day,
        at.hour,
        at.minute,
    }


def _lines(
    drafts: list[DraftLine],
    ids: dict[str, s.DiaryFact],
    counted: set[int],
    tz: ZoneInfo,
) -> list[s.StoryLine]:
    kept: list[s.StoryLine] = []
    for draft in drafts:
        cited = [ids[i] for i in dict.fromkeys(draft.facts) if i in ids]
        text = _plain(draft.text)
        if not cited or not text:
            continue
        backed = counted.union(*(_backed(f, tz) for f in cited))
        titles = " ".join(f.title for f in cited)
        if any(c not in titles for c in _CONTACT.findall(text)):
            continue
        if _numbers(text) <= backed:
            kept.append(s.StoryLine(text=text, facts=[f.ref for f in cited]))
    return kept[:MAX_LINES]


def check(draft: DiaryDraft, facts: s.Facts, tz: ZoneInfo) -> s.Story | None:
    """The story with only the lines the facts back; None when no summary line is left."""
    ids, counted = short_ids(facts.facts), set(facts.counts.values())
    summary = _lines(draft.summary, ids, counted, tz)
    if not summary:
        return None
    ideas = [t for t in map(_plain, draft.ideas) if t and not _CONTACT.search(t)]
    return s.Story(
        summary=summary,
        highlights=_lines(draft.highlights, ids, counted, tz),
        open=_lines(draft.open, ids, counted, tz),
        ideas=ideas[:MAX_IDEAS],
    )
