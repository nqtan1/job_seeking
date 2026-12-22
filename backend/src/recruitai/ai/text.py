"""Small helpers for building prompts and checking what a model quoted."""

import json
import re
import unicodedata
from collections.abc import Callable, Sequence
from typing import Any


def fence(text: str) -> str:
    """Untrusted text goes between our markers: it must not be able to close one or open another."""
    return text.replace("<", "‹").replace(">", "›")


def newest[T](
    items: Sequence[T], size: Callable[[T], int], *, max_items: int, max_chars: int
) -> list[T]:
    """The newest ``items`` (oldest first in, oldest first out) that fit both limits: a prompt's
    history window, so a long conversation or run never overflows a small model."""
    kept: list[T] = []
    used = 0
    for item in reversed(items):
        if len(kept) >= max_items or used + size(item) > max_chars:
            break
        kept.append(item)
        used += size(item)
    return kept[::-1]


JOB_CHARS = 12_000  # an ad's free text beyond this is padding


def job_block(data: dict[str, Any]) -> str:
    """A job ad for a prompt: written by a stranger, so fenced, and its free text bounded."""
    body = data.get("job_description_text")
    if isinstance(body, str):
        data = {**data, "job_description_text": body[:JOB_CHARS]}
    return fence(compact_json(data))[: 2 * JOB_CHARS]


def compact_json(data: Any) -> str:
    """Compact, unicode-preserving JSON for putting profile/job/letter data in a prompt
    (indent and escaped accents would only cost tokens)."""
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


_PUNCT = str.maketrans("‘’“”–—", "''\"\"--")


def fold(s: str) -> tuple[str, list[tuple[int, int]]]:
    """NFKC + ASCII quotes/dashes + collapsed whitespace, with the original span of each char."""
    clusters: list[
        tuple[str, int, int]
    ] = []  # (raw, start, end): base char + its accents
    for i, c in enumerate(s):
        if clusters and (
            unicodedata.combining(c) or (c.isspace() and clusters[-1][0].isspace())
        ):
            clusters[-1] = (clusters[-1][0] + c, clusters[-1][1], i + 1)
        else:
            clusters.append((c, i, i + 1))
    text, spans = "", []
    for raw, a, b in clusters:
        f = (
            " "
            if raw.isspace()
            else unicodedata.normalize("NFKC", raw).translate(_PUNCT)
        )
        text += f
        spans += [(a, b)] * len(f)
    return text, spans


def locate(quote: str, text: str, *, min_chars: int = 8) -> str | None:
    """``quote`` as the exact passage of ``text`` it copies (unicode/whitespace-tolerant, case-
    sensitive), or None. Shorter than ``min_chars`` only counts when it is the whole text."""
    fq = fold(quote)[0].strip()
    ft, spans = fold(text)
    if not fq or (len(fq) < min_chars and fq != ft.strip()):
        return None
    i = ft.find(fq)
    return None if i < 0 else text[spans[i][0] : spans[i + len(fq) - 1][1]]


_ADDRESS = re.compile(r"https://[^\s<>\[\]\"'`«»“”]+", re.IGNORECASE)


def addresses(text: str) -> set[str]:
    """Every https address written in ``text``, with and without the punctuation that closes it."""
    found = set(_ADDRESS.findall(text))
    for url in list(found):
        while url.endswith(tuple(").,;:!?*_")):
            url = url[:-1]
            found.add(url)
    return found


def without_addresses(text: str) -> str:
    """``text`` with its https addresses taken out: model-written text the person may send on as
    their own message, whose addresses an agent would then be free to open (ADR 0069)."""
    return _ADDRESS.sub("…", text)
