"""The one way to read a public https page (ADR 0032): the text of a page or of a PDF, and the page's
links to its own site, the network closed to everything else. Moved out of ``agents/blocks/web.py`` unchanged; it raises ``ToolFailed`` codes."""

import asyncio
import ipaddress
import re
import socket
from html.parser import HTMLParser
from typing import ClassVar
from urllib.parse import quote, urljoin, urlsplit

import httpx
import pypdfium2

from recruitai.core.pdfium import lock as pdfium_lock
from recruitai.core.tools import ToolFailed, one_line, visible

MAX_PAGE_BYTES = 1024 * 1024
MAX_REDIRECTS = 3
FETCH_TIMEOUT_S = 10.0
MAX_TEXT = 20_000
MAX_PDF_BYTES = 10 * 1024 * 1024
PDF_TIMEOUT_S = 30.0  # a report is bigger than a page, and slower to come
MAX_PDF_PAGES = 60
MAX_LINKS = 30
LABEL_CHARS = 80
MAX_LINK = 200  # characters: a longer address is a tracker, not a page to read next
# files a reader gets no text from
_NO_TEXT = (".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp", ".ico", ".mp4", ".mp3", ".zip",
            ".css", ".js", ".xml", ".json", ".docx", ".xlsx", ".pptx")  # fmt: skip


class UrlNotAllowed(ToolFailed):
    code = "url_not_allowed"
    default_detail = "That address cannot be opened."


class PageUnavailable(ToolFailed):
    """The page's own site refused, timed out or sent no readable text: the user's address,
    not a broken tool (a 4xx, so the Tools page health does not count it)."""

    status_code = 422
    code = "page_unavailable"
    default_detail = (
        "That page could not be read. Check the address or try another page."
    )


async def _public_address(host: str) -> str:
    """One public IP for the host. A name that resolves to a private, loopback, link-local or
    metadata address is refused, so a page address can never reach our own network."""
    try:
        ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        pass
    else:
        raise UrlNotAllowed()  # a bare IP is never needed for a public page
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(
            host, 443, type=socket.SOCK_STREAM
        )
    except OSError as exc:  # the name does not resolve: the user's address
        raise PageUnavailable() from exc
    addresses = [ipaddress.ip_address(i[4][0]) for i in infos]
    if not addresses or not all(a.is_global for a in addresses):
        raise UrlNotAllowed()
    return str(addresses[0])


class Page(str):
    """A page's text, with the address it was finally read from (after any redirect) and the pages
    of the same site it links to, as (words of the link, address)."""

    url: str = ""
    links: tuple[tuple[str, str], ...] = ()


class _Text(HTMLParser):
    SKIP: ClassVar[frozenset[str]] = frozenset(
        {"script", "style", "noscript", "template", "svg", "head"}
    )

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.links: list[tuple[str, str]] = []  # (words, address as written)
        self._skip = 0
        self._href: str | None = None
        self._words: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._skip += tag in self.SKIP
        if tag == "a":
            self._close()
            self._href = dict(attrs).get("href")
        if tag in ("p", "br", "div", "li", "h1", "h2", "h3", "tr"):
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        self._skip = max(0, self._skip - (tag in self.SKIP))
        if tag == "a":
            self._close()

    def handle_data(self, data: str) -> None:
        if not self._skip:
            self.parts.append(data)
            if self._href is not None:
                self._words.append(data)

    def _close(self) -> None:
        if self._href:
            self.links.append(("".join(self._words), self._href))
        self._href, self._words = None, []


def _site(host: str) -> str:
    return host.lower().removeprefix("www.")


def same_site(links: list[tuple[str, str]], base: str) -> tuple[tuple[str, str], ...]:
    """The pages of ``base``'s own site among a page's links, each once, in the page's order: what a
    reader may open next. Another site's address stays out: a page could send the reader anywhere."""
    here = _site(urlsplit(base).hostname or "")
    found: dict[str, str] = {}
    for words, href in links:
        try:
            parts = urlsplit(urljoin(base, href.strip()))
            host, port = _site(parts.hostname or ""), parts.port
        except ValueError:
            continue
        if parts.scheme != "https" or port not in (None, 443) or parts.username:
            continue
        if host != here and not host.endswith(f".{here}"):
            continue
        url = quote(parts._replace(fragment="").geturl(), safe=":/?#[]@!$&'()*+,;=%~")
        label = one_line(visible(words))[:LABEL_CHARS]
        if (
            label and len(url) <= MAX_LINK and url != base
            and not parts.path.lower().endswith(_NO_TEXT)
        ):  # fmt: skip
            found.setdefault(url, label)
    return tuple((label, url) for url, label in found.items())[:MAX_LINKS]


def links_text(links: tuple[tuple[str, str], ...]) -> str:
    """The links as a model reads them, one a line."""
    return "\n".join(f"{label}: {url}" for label, url in links)


def pdf_text(data: bytes) -> str:
    """What a PDF says, page by page ("" for a scan or a file that does not open). The lock is taken
    per page, so a long file does not hold up another reader."""
    out: list[str] = []
    size = 0
    try:
        with pdfium_lock:
            pdf = pypdfium2.PdfDocument(data)
        try:
            for n in range(min(len(pdf), MAX_PDF_PAGES)):
                with pdfium_lock:
                    page = pdf[n].get_textpage().get_text_bounded()
                if words := visible(page.replace("\r\n", "\n")).strip():
                    out.append(f"[page {n + 1}]\n{words}")
                    size += len(out[-1])
                if size > MAX_TEXT:
                    break
        finally:
            with pdfium_lock:
                pdf.close()
    except pypdfium2.PdfiumError:
        return ""
    return "\n\n".join(out)[:MAX_TEXT]


def page_text(markup: str) -> str:
    return _parse(markup)[0]


def _parse(markup: str) -> tuple[str, list[tuple[str, str]]]:
    parser = _Text()
    parser.feed(markup)
    text = re.sub(r"[ \t\r\f\v]+", " ", "".join(parser.parts))
    return re.sub(r"\n\s*\n+", "\n\n", text).strip()[:MAX_TEXT], parser.links


async def pin(url: str) -> tuple[str, str]:
    """The one outbound address check for user-given URLs: https on 443, no user info, a host
    that resolves only to public addresses. Returns the URL with the host replaced by the checked
    IP (connect there, send ``Host`` and SNI as the name) and the host name. Every hop of a
    redirect goes through it again."""
    try:
        parts = urlsplit(url)
        host, port = parts.hostname or "", parts.port
    except ValueError:  # a broken port or bracket
        raise UrlNotAllowed() from None
    if parts.scheme != "https" or port not in (None, 443) or parts.username:
        raise UrlNotAllowed()
    if not host:
        raise UrlNotAllowed()
    ip = await _public_address(host)
    return parts._replace(netloc=f"[{ip}]" if ":" in ip else ip).geturl(), host


async def fetch(url: str) -> Page:
    """GET a public https page or PDF and return its text. https on 443 only, every hop (redirects
    too) re-checked, the connection pinned to the checked IP, 1 MiB and 10 s at most (a PDF: 10 MiB
    and 30 s). Anything the
    target site does wrong (an error, a timeout, no text) is ``PageUnavailable``: the user's page,
    not a broken tool."""
    try:
        return await _fetch(url)
    except (TimeoutError, httpx.HTTPError) as exc:
        raise PageUnavailable() from exc


async def _fetch(url: str) -> Page:
    async with asyncio.timeout(FETCH_TIMEOUT_S) as clock:
        async with httpx.AsyncClient(follow_redirects=False) as client:
            for _ in range(MAX_REDIRECTS + 1):
                pinned, host = await pin(url)
                async with (
                    client.stream(
                        "GET",
                        pinned,
                        headers={
                            "Host": host,
                            "User-Agent": "RecruitAI-automation",
                            "Accept-Encoding": "identity",  # no compression: the size cap is real
                        },
                        extensions={"sni_hostname": host},
                    ) as response
                ):
                    if response.is_redirect:
                        url = urljoin(url, response.headers.get("location", ""))
                        continue
                    if response.status_code >= 400:
                        raise PageUnavailable()
                    if (
                        response.headers.get("content-encoding", "identity")
                        != "identity"
                    ):
                        raise PageUnavailable()
                    kind = (
                        response.headers.get("content-type", "").split(";")[0].strip()
                    )
                    if kind == "application/pdf":
                        clock.reschedule(clock.when() + PDF_TIMEOUT_S - FETCH_TIMEOUT_S)  # type: ignore[operator]
                        return await _pdf(response, url)
                    if kind not in ("text/html", "text/plain", "application/xhtml+xml"):
                        raise PageUnavailable()
                    body = b""
                    async for chunk in response.aiter_bytes():
                        body += chunk
                        if len(body) > MAX_PAGE_BYTES:
                            break
                    text = body[:MAX_PAGE_BYTES].decode(
                        response.encoding or "utf-8", errors="replace"
                    )
                    words, links = (
                        (text[:MAX_TEXT], []) if kind == "text/plain" else _parse(text)
                    )
                    page = _page(words, url)
                    page.links = same_site(links, page.url)
                    return page
    raise PageUnavailable()  # too many redirects


def _page(words: str, url: str) -> Page:
    page = Page(words)
    # the address may come from a Location header: nothing invisible in it
    page.url = quote(url, safe=":/?#[]@!$&'()*+,;=%~")
    return page


async def _pdf(response: httpx.Response, url: str) -> Page:
    """A PDF is read whole or not at all: half of one does not open."""
    data = bytearray()
    async for chunk in response.aiter_bytes():
        data += chunk
        if len(data) > MAX_PDF_BYTES:
            raise PageUnavailable()
    words = await asyncio.to_thread(pdf_text, bytes(data))
    if not words:
        raise PageUnavailable()  # a scan, or not a PDF
    return _page(words, url)
