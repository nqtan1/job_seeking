"""The research report (tool ``research_report``): a fixed pipeline, not an agent. One call plans
the searches, one grounded call per search finds pages, the pages are read, one call writes the
report, and the citations are checked by code. The model never writes the list of sources.

Knows nothing of flows or the database: the gateway and the page fetcher are handed in. Paid
calls are never retried (``MAX_AI_CALLS`` is the true maximum of one run)."""

import asyncio
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import zip_longest
from typing import Any

from pydantic import BaseModel, Field

from recruitai.ai.gateway import LLMGateway, Part, Source, TextPart
from recruitai.ai.prompts import research as prompts
from recruitai.ai.prompts.language import with_language
from recruitai.core.language import Language
from recruitai.core.tools import one_line, visible
from recruitai.modules.agents.blocks.errors import SearchUnavailable
from recruitai.modules.agents.helpers.runner import data_block

__all__ = [
    "QuotedClaim",
    "Report",
    "Source",
    "check_citations",
    "research",
    "unchecked_note",
]

MAX_QUERIES = 3
MAX_AI_CALLS = 2 + MAX_QUERIES  # plan, the searches, write
MAX_PAGES = 6  # pages read into the report
MAX_FETCHES = 12  # addresses tried: many sites refuse automated readers
PAGE_CHARS = 6_000
MAX_QUESTION = 2_000
MAX_QUERY = 200
MAX_REPORT = 20_000  # what a review may send back

_CITATION = re.compile(r"\[(\d+(?:\s*[,–-]\s*\d+)*)\]")  # [1], [1, 3], [1-3]
# absolute addresses, and the "www." / "//host" forms a reader would still click
_URL = re.compile(
    r"(?:https?://|(?<![\w/:.])(?://|www\.)(?=[\w-]+\.\w))[^\s<>\[\]\"'`«»“”]+",
    re.IGNORECASE,
)
YEAR = 1900  # "[2025]" is a year, not a citation

_ISSUES: dict[str, dict[str, str]] = {
    "en": {
        "unknown": "Citation [{}] has no matching source.",
        "url": "This address is not one of the sources: {}",
        "none": "The report cites no source.",
        "unread": "No page could be read.",
        "unchecked": "Quotes not found in their page (claims kept, marked unchecked): {}.",
    },
    "fr": {
        "unknown": "La citation [{}] ne correspond à aucune source.",
        "url": "Cette adresse ne fait pas partie des sources : {}",
        "none": "Le rapport ne cite aucune source.",
        "unread": "Aucune page n'a pu être lue.",
        "unchecked": "Citations introuvables dans leur page (affirmations gardées, marquées non vérifiées) : {}.",
    },
    "vi": {
        "unknown": "Trích dẫn [{}] không có nguồn tương ứng.",
        "url": "Địa chỉ này không nằm trong các nguồn: {}",
        "none": "Báo cáo không trích dẫn nguồn nào.",
        "unread": "Không đọc được trang nào.",
        "unchecked": "Trích dẫn không tìm thấy trong trang (giữ lại, đánh dấu chưa kiểm chứng): {}.",
    },
}
_NOT_FOUND: dict[str, str] = {
    "en": "Nothing was found: no web page could be read for this question.",
    "fr": "Rien n'a été trouvé : aucune page web n'a pu être lue pour cette question.",
    "vi": "Không tìm thấy gì: không đọc được trang web nào cho câu hỏi này.",
}


# called between the slow stages, so the run is not taken for dead and resumed (paid twice)
Beat = Callable[[], Awaitable[None]]


async def _no_beat() -> None:
    pass


class QuotedClaim(BaseModel):
    text: str
    page: int  # the page number cited, 1-based
    quote: str  # copied from that page: checked by ``work.evidence``, never trusted


@dataclass(frozen=True)
class Report:
    report: str
    sources: list[Source]  # sources[i] is citation [i+1]
    notes: str  # what the checks found, one line each ("" = nothing)
    suggestions_html: str | None  # Google Search Suggestions, shown with the report
    texts: list[str] = field(
        default_factory=list
    )  # texts[i] is the page read for sources[i]
    claims: list[QuotedClaim] = field(default_factory=list)


class ResearchQueries(BaseModel):
    queries: list[str] = Field(default_factory=list)


class ResearchText(BaseModel):
    report: str
    claims: list[QuotedClaim] = Field(default_factory=list)


MAX_CLAIMS = 8


def unchecked_note(count: int, language: str) -> str:
    """The notes line for claims whose quote was not found in its page ("" when none)."""
    return _ISSUES[language]["unchecked"].format(count) if count else ""


def check_citations(report: str, sources: list[Source]) -> list[str]:
    """One line per problem: a ``[n]`` without a source n, an address that is not a source's, or
    no citation at all. Deterministic; a source never cited is not a problem."""
    return _check(report, sources, "en")


def _cited(report: str) -> list[int]:
    """Every source number the report cites, ranges written out."""
    cited: list[int] = []
    for group in _CITATION.findall(report):
        for part in group.split(","):
            first, *rest = (int(n) for n in re.findall(r"\d+", part))
            last = rest[-1] if rest else first
            if first >= YEAR:
                continue
            # a runaway range is checked by its ends only
            span = range(first, last + 1) if first <= last <= first + 50 else ()
            cited += span or (first, last)
    return cited


def _check(report: str, sources: list[Source], language: str) -> list[str]:
    text = _ISSUES[language]
    cited = _cited(report)
    issues = [
        text["unknown"].format(n)
        for n in sorted(set(cited))
        if not 1 <= n <= len(sources)
    ]
    known = {s.uri for s in sources}
    for url in dict.fromkeys(u.rstrip(".,;:!?") for u in _URL.findall(report)):
        trimmed = url  # drop closing punctuation until it is a source's address
        while trimmed not in known and trimmed.endswith(tuple(").,;:!?")):
            trimmed = trimmed[:-1]
        if trimmed not in known:
            issues.append(text["url"].format(url))
    if not cited:
        issues.append(text["none"])
    return issues


def lessons_block(lessons: list[dict[str, Any]] | None) -> str:
    """The user's ratings of earlier runs as lines of text ("" = none), for a data block."""
    lines = [
        f"- {'liked' if x.get('rating') == 1 else 'disliked'}: {note}"
        for x in lessons or []
        if (note := one_line(str(x.get("note") or ""))[:MAX_QUERY])
    ]
    return "\n".join([prompts.LESSONS_INTRO, *lines]) if lines else ""


async def research(
    llm: LLMGateway,
    fetch: Callable[[str], Awaitable[str]],
    *,
    question: str,
    focus: str = "",
    language: str = "en",
    lessons: list[dict[str, Any]] | None = None,
    beat: Beat = _no_beat,
) -> Report:
    if not llm.capabilities(prompts.SEARCH_FEATURE).web_grounding:
        raise SearchUnavailable()  # before anything is paid for
    lang: Language = "fr" if language == "fr" else "vi" if language == "vi" else "en"
    ask: list[Part] = [data_block("question", question[:MAX_QUESTION])]
    if focus.strip():
        ask.append(data_block("focus", focus[:MAX_QUESTION]))
    today = datetime.now(UTC).date().isoformat()

    plan = await llm.generate(
        schema=ResearchQueries,
        system=prompts.PLAN_SYSTEM.format(today=today),
        parts=ask,
        feature=prompts.PLAN_FEATURE,
    )
    queries = [q for raw in plan.queries if (q := one_line(raw)[:MAX_QUERY])]
    queries = list(dict.fromkeys(queries))[:MAX_QUERIES]
    found, html = await _search(llm, queries or [one_line(question)[:MAX_QUERY]], beat)
    pages = await _read(fetch, found, beat)
    if not pages:
        return Report(_NOT_FOUND[lang], [], _ISSUES[lang]["unread"], html)

    if block := lessons_block(lessons):
        ask.append(data_block(prompts.LESSONS_BLOCK, block))
    for n, (source, text) in enumerate(pages, 1):
        ask.append(data_block(f"page {n}", f"Title: {source.title}\n\n{text}"))
    ask.append(TextPart("Write the report that answers the question."))
    system = prompts.WRITE_SYSTEM.format(today=today, lessons=prompts.LESSONS_BLOCK)
    await beat()
    out = await llm.generate(
        schema=ResearchText,
        system=with_language(system, lang),
        parts=ask,
        feature=prompts.WRITE_FEATURE,
        model="smart",
    )
    report = visible(out.report).strip()[:MAX_REPORT]
    sources = [source for source, _ in pages]
    notes = "\n".join(_check(report, sources, lang))
    texts = [text for _, text in pages]
    return Report(report, sources, notes, html, texts, out.claims[:MAX_CLAIMS])


async def _search(
    llm: LLMGateway, queries: list[str], beat: Beat
) -> tuple[list[Source], str | None]:
    """The pages the searches point to, each once, taking turns between the searches so every
    query gets read. Each search counts against the daily quota (``continuation=False``)."""
    hits: list[list[Source]] = []
    html: list[str] = []
    for query in queries:
        await beat()
        answer = await llm.ground(
            query=query,
            system=prompts.SEARCH_SYSTEM,
            feature=prompts.SEARCH_FEATURE,
            continuation=False,
        )
        hits.append(answer.sources)
        if answer.suggestions_html:
            html.append(answer.suggestions_html)
    merged = {s.uri: s for turn in zip_longest(*hits) for s in turn if s is not None}
    return list(merged.values()), "".join(html) or None


async def _read(
    fetch: Callable[[str], Awaitable[str]], found: list[Source], beat: Beat
) -> list[tuple[Source, str]]:
    """Up to ``MAX_PAGES`` readable pages, each under the address it was finally read from (search
    links are often redirects). A page that cannot be read is skipped, whatever went wrong."""
    pages: dict[str, tuple[Source, str]] = {}
    left = found[:MAX_FETCHES]
    while left and len(pages) < MAX_PAGES:
        await beat()
        batch, left = left[: MAX_PAGES - len(pages)], left[MAX_PAGES - len(pages) :]
        texts = await asyncio.gather(
            *(fetch(s.uri) for s in batch), return_exceptions=True
        )
        for hit, text in zip(batch, texts, strict=True):
            if isinstance(text, str) and text.strip():
                url = getattr(text, "url", "") or hit.uri
                # the title is page-controlled: no address may ride along into the sources list
                title = one_line(_URL.sub("", visible(hit.title)))[:150] or url
                pages.setdefault(url, (Source(title, url), visible(text)[:PAGE_CHARS]))
    return list(pages.values())
