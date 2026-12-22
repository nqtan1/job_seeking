"""Human-friendly download names ("Motivation letter - Ada Lovelace - Acme.pdf").

Names are display-only: storage keys never come from them (``core/storage.object_key``).
"""

import re
from urllib.parse import quote

_UNSAFE = re.compile(r'[\x00-\x1f\x7f/\\:*?"<>|;]+')


def safe_filename(*parts: str | None, ext: str = "") -> str:
    """Join the non-empty parts with " - ", drop characters that break headers or file systems
    (accents and other letters are kept), cap the length."""
    text = " - ".join(
        p for p in (_UNSAFE.sub(" ", p or "").strip() for p in parts) if p
    )
    text = re.sub(r"\s+", " ", text)[:100].strip(" .") or "Document"
    return f"{text}.{ext}" if ext else text


def uploaded_name(name: str | None) -> str | None:
    """The name of a file as its owner knows it, cleaned for display ("CV Backend.pdf"): the
    extension is kept, None when nothing is left of it."""
    stem, dot, ext = (name or "").rpartition(".")
    if not dot or not ext.isalnum() or len(ext) > 5:
        stem, ext = name or "", ""
    return safe_filename(stem, ext=ext) if _UNSAFE.sub("", stem).strip(" .") else None


def content_disposition(filename: str, *, attachment: bool) -> str:
    """``inline`` shows it in the browser; ``attachment`` saves it. The ASCII fallback keeps old
    browsers working, ``filename*`` carries the real (UTF-8) name."""
    ascii_name = filename.encode("ascii", "ignore").decode() or "download"
    kind = "attachment" if attachment else "inline"
    return f"{kind}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}"
