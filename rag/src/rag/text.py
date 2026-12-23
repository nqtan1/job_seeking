"""Pure text rules: cutting pages into passages, and the form in which names are compared."""

import re
import unicodedata
from collections.abc import Sequence

CHUNKER = 1  # bump on any change to ``chunk``: every paper is then sent and read again
CHUNK_WORDS = 500
OVERLAP_WORDS = 60
MIN_WORDS = 400  # past this, a passage may end early at a paragraph or page break
MAX_CHARS = 8000  # 500 "words" of a hostile file can be one huge run of characters
MAX_CHUNKS = 3000  # ~1.3 million words; what follows is not indexed
MAX_TERMS = 32

_PARAGRAPH = re.compile(r"\n\s*\n")
_WORD = re.compile(r"\w+")
_NOT_NAME = re.compile(r"[^\w+#]+")  # keeps C++ and C#


def chunk(pages: Sequence[tuple[int, str]]) -> list[tuple[int, str]]:
    """(start page, text) passages over (page number, page text), each starting ``OVERLAP_WORDS``
    before the last one ended."""
    words: list[tuple[str, int]] = []
    breaks: list[int] = []
    for n, text in pages:
        for paragraph in _PARAGRAPH.split(text.replace("\x00", "")):
            words += [(w, n) for w in paragraph.split()]
            breaks.append(len(words))
    out: list[tuple[int, str]] = []
    start = 0
    while start < len(words) and len(out) < MAX_CHUNKS:
        end = min(start + CHUNK_WORDS, len(words))
        if end < len(words):
            end = max((b for b in breaks if start + MIN_WORDS <= b <= end), default=end)
        text = " ".join(w for w, _ in words[start:end])[:MAX_CHARS]
        out.append((words[start][1], text))
        if end == len(words):
            break
        start = end - OVERLAP_WORDS
    return out


def norm(name: str) -> str:
    """Accents stay: in Vietnamese they make another word."""
    folded = unicodedata.normalize("NFKC", name).casefold()
    return _NOT_NAME.sub(" ", folded).strip()


def contains(text_norm: str, name_norm: str) -> bool:
    """Whole words only, both already ``norm``-ed."""
    return f" {name_norm} " in f" {text_norm} "


def terms(query: str) -> list[str]:
    """The distinct words of a question, for the text index."""
    return list(dict.fromkeys(w.lower() for w in _WORD.findall(query)))[:MAX_TERMS]
