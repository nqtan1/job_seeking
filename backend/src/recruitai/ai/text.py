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


def short_addresses(text: str) -> dict[str, str]:
    """A short stand-in for each long address of ``text`` (a search result is ~200 random characters,
    which a model pays for at every step and miscopies). Stable: numbered in order of appearance."""
    found = dict.fromkeys(m.rstrip(").,;:!?*_") for m in _ADDRESS.findall(text))
    long = [url for url in found if len(url) > 100]
    return {url: f"https://sources.example/{n}" for n, url in enumerate(long, 1)}


def swap(text: str, short: dict[str, str]) -> str:
    """``text`` with the stand-ins of ``short_addresses`` in place of the long addresses."""
    for url in sorted(short, key=len, reverse=True):
        text = text.replace(url, short[url])
    return text


_STAND_IN = re.compile(r"https://sources\.example/\d+")


def restore(text: str, short: dict[str, str]) -> str:
    """The opposite of ``swap``; a stand-in that never existed stays, ``known_links`` removes it."""
    whole = {s: url for url, s in short.items()}
    return _STAND_IN.sub(lambda m: whole.get(m[0], m[0]), text)


# no "[" in the words, and a length: hostile text must not make the search slow
_LINK = re.compile(
    r"\[([^\[\]\n]{1,300})\]\((https?://[^\s)]+)(?:\s+\"[^\"\n]{0,300}\")?\)"
)


# the same in an answer block (``ai/blocks.py`` offers), whose addresses are JSON
_JSON_LINK = re.compile(r'"url"\s*:\s*"(https?://[^\s"]+)"')


def _https(text: str) -> str:
    return text.replace("http://", "https://")


def known_links(text: str, *seen: str) -> str:
    """``text`` with every Markdown link whose address is not in ``seen`` (what the model was really
    given) turned into plain words: a model can write an address that never existed."""
    known = set().union(*(addresses(_https(s)) for s in seen))
    kept = _LINK.sub(lambda m: m[0] if _https(m[2]) in known else m[1], text)
    kept = _JSON_LINK.sub(
        lambda m: m[0] if _https(m[1]) in known else '"url": ""', kept
    )
    return _STAND_IN.sub("", kept)


def without_addresses(text: str) -> str:
    """``text`` with its https addresses taken out: model-written text the person may send on as
    their own message, whose addresses an agent would then be free to open (ADR 0069)."""
    return _ADDRESS.sub("…", text)
