"""Pure helpers of the library (ADR 0058): page text with line boxes from a PDF, the title and DOI
of a paper, and the sanitiser for saved web pages. No database, no storage, no FastAPI."""

import re
from html import escape
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urlparse

import pypdfium2

from recruitai.core.pdfium import lock

MAX_PAGES = 300
MAX_TITLE = 300
MAX_CHARS = 2_000_000  # text of the whole file
MAX_BOXES_PAGE = 20_000
MAX_BOXES = 200_000  # lines of the whole file
_DOI = re.compile(r"\b(10\.\d{4,9}/[^\s\"<>]+)", re.IGNORECASE)


class ExtractFailed(Exception):
    """Unreadable file, or past a limit (a hostile PDF): the task ends with ``extract_failed``."""


def extract_pages(data: bytes) -> list[dict[str, Any]]:
    """``[{n, width, height, text, boxes: [{x, y, w, h, text}]}]``; boxes are one per text line, as
    fractions (0-1) of the page, origin top-left. A rotated page keeps its text but has no boxes.
    Raises ``ExtractFailed`` for a file pdfium cannot read or one past the limits."""
    out: list[dict[str, Any]] = []
    chars = boxes = 0
    try:
        with lock:
            pdf = pypdfium2.PdfDocument(data)
        try:
            for i in range(min(len(pdf), MAX_PAGES)):
                with (
                    lock
                ):  # one page at a time: other PDF work gets its turn between pages
                    page = _page(pdf[i], i + 1)
                chars += len(page["text"])
                boxes += len(page["boxes"])
                if chars > MAX_CHARS or boxes > MAX_BOXES:
                    raise ExtractFailed
                out.append(page)
        finally:
            with lock:
                pdf.close()
    except pypdfium2.PdfiumError:
        raise ExtractFailed from None
    if not out:
        raise ExtractFailed
    return out


def _page(page: Any, n: int) -> dict[str, Any]:
    width, height = page.get_size()
    tp = page.get_textpage()
    boxes: list[dict[str, Any]] = []
    if not page.get_rotation():
        if tp.count_rects() > MAX_BOXES_PAGE:
            raise ExtractFailed
        for i in range(tp.count_rects()):
            left, bottom, right, top = tp.get_rect(i)
            text = " ".join(tp.get_text_bounded(left, bottom, right, top).split())
            if text and right > left and top > bottom:
                boxes.append(
                    {
                        "x": left / width,
                        "y": 1 - top / height,
                        "w": (right - left) / width,
                        "h": (top - bottom) / height,
                        "text": text,
                    }
                )
    text = tp.get_text_range()
    return {"n": n, "width": width, "height": height, "text": text, "boxes": boxes}


def title_of(first_page_text: str) -> str | None:
    """First non-empty line of the first page."""
    # ponytail: no PDF metadata title; read it too if first lines prove poor titles.
    for line in first_page_text.splitlines():
        if line.strip():
            return " ".join(line.split())[:MAX_TITLE]
    return None


def doi_of(text: str) -> str | None:
    found = _DOI.search(text)
    return found.group(1).rstrip(".,;)]}").lower() if found else None


# --- saved web pages -------------------------------------------------------------------------

_KEEP = frozenset(
    {
        "a",
        "abbr",
        "article",
        "aside",
        "b",
        "blockquote",
        "br",
        "caption",
        "cite",
        "code",
        "dd",
        "div",
        "dl",
        "dt",
        "em",
        "figcaption",
        "figure",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "i",
        "img",
        "li",
        "main",
        "mark",
        "ol",
        "p",
        "pre",
        "q",
        "s",
        "section",
        "small",
        "span",
        "strong",
        "sub",
        "sup",
        "table",
        "tbody",
        "td",
        "tfoot",
        "th",
        "thead",
        "time",
        "tr",
        "u",
        "ul",
    }
)
_VOID = frozenset({"br", "hr", "img"})
_DROP_WITH_CONTENT = frozenset(
    {
        "script",
        "style",
        "iframe",
        "frame",
        "frameset",
        "object",
        "embed",
        "applet",
        "noscript",
        "template",
        "svg",
        "math",
        "form",
        "select",
        "textarea",
        "button",
        "title",
    }
)
_ATTRS = {"a": {"href"}, "img": {"src", "alt"}, "td": {"colspan", "rowspan"}}
_ATTRS["th"] = _ATTRS["td"]
_SCHEMES = {"a": {"http", "https", "mailto"}, "img": {"http", "https"}}


class _Sanitiser(HTMLParser):
    """Allow-list: unknown tags lose the tag but keep their text (except the dropped ones, which
    lose their content too); only a few attributes survive, links only to http(s) and mailto."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.open: list[str] = []
        self.skip = 0  # depth inside a dropped-with-content tag

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _DROP_WITH_CONTENT:
            self.skip += 1
            return
        if self.skip or tag not in _KEEP:
            return
        kept = ""
        for name, value in attrs:
            if name in _ATTRS.get(tag, ()) and value is not None:
                if name in ("href", "src") and not _safe_url(value, _SCHEMES[tag]):
                    continue
                kept += f' {name}="{escape(value, quote=True)}"'
        if tag == "a":
            kept += ' rel="noopener noreferrer nofollow"'
        self.out.append(f"<{tag}{kept}>")
        if tag not in _VOID:
            self.open.append(tag)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _DROP_WITH_CONTENT:
            return  # `<script/>` has no content to skip
        self.handle_starttag(tag, attrs)
        if tag not in _VOID and tag in _KEEP and not self.skip:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        if tag in _DROP_WITH_CONTENT:
            self.skip = max(0, self.skip - 1)
        elif not self.skip and tag in self.open:
            while self.open:
                top = self.open.pop()
                self.out.append(f"</{top}>")
                if top == tag:
                    break

    def handle_data(self, data: str) -> None:
        if not self.skip:
            self.out.append(escape(data))

    def close(self) -> None:
        super().close()
        while self.open:
            self.out.append(f"</{self.open.pop()}>")


def _safe_url(value: str, schemes: set[str]) -> bool:
    cleaned = "".join(ch for ch in value if ch > " ")  # `java\tscript:` tricks
    return urlparse(cleaned).scheme.lower() in schemes


def sanitise_html(html: str) -> str:
    """The saved page as inert markup: no scripts, event handlers, frames, forms or styles."""
    parser = _Sanitiser()
    parser.feed(html)
    parser.close()
    return "".join(parser.out)


def clean_text(value: str) -> str:
    """Lone surrogates (never valid UTF-8) become ?, so storing the text cannot fail."""
    return value.encode("utf-8", "replace").decode()
