"""The one outside fetch (ADR 0032): refuses what it must, caps what it reads."""

import asyncio
import socket

import httpx
import pytest

from recruitai.core.http_fetch import (
    MAX_LINKS,
    MAX_PDF_BYTES,
    MAX_TEXT,
    PageUnavailable,
    fetch,
    links_text,
)
from recruitai.core.tools import ToolFailed

HOSTS = {"good.example": "93.184.216.34", "evil.example": "10.0.0.5"}


@pytest.fixture(autouse=True)
async def dns(monkeypatch):
    async def getaddrinfo(host, port, **kw):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (HOSTS[host], port))]

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)


def _answer(monkeypatch, response: httpx.Response):
    async def send(self, request, **kw):
        response.request = request
        return response

    monkeypatch.setattr(httpx.AsyncClient, "send", send)


@pytest.mark.parametrize(
    ("url", "answer"),
    [
        ("http://good.example/", None),  # not https
        ("https://good.example:8443/", None),  # not 443
        ("https://good.example:abc/", None),  # not a port: refused, never a crash
        ("https://127.0.0.1/", None),  # a bare loopback IP
        ("https://10.0.0.1/", None),  # a bare private IP
        ("https://evil.example/", None),  # a name that resolves to a private address
        (
            "https://good.example/",  # a redirect to a private address
            httpx.Response(302, headers={"location": "https://evil.example/x"}),
        ),
    ],
)
async def test_refuses(monkeypatch, url, answer):
    if answer is not None:
        _answer(monkeypatch, answer)
    with pytest.raises(ToolFailed) as err:
        await fetch(url)
    assert err.value.code == "url_not_allowed"


async def test_a_2_mb_page_is_read_to_1_mb_and_20k_chars(monkeypatch):
    _answer(
        monkeypatch,
        httpx.Response(
            200, headers={"content-type": "text/plain"}, content=b"a" * 2_000_000
        ),
    )
    page = await fetch("https://good.example/")
    assert len(page) == MAX_TEXT and page.url == "https://good.example/"


async def test_a_page_gives_the_links_to_its_own_site_only(monkeypatch):
    html = """
      <a href="/careers#top">Work <b>with us</b></a> <a href="/careers">Again</a>
      <a href="https://jobs.good.example/dev?id=2">Developer</a>
      <a href="https://other.example/?steal=1">Elsewhere</a>
      <a href="https://good.example.evil.example/">Look-alike</a>
      <a href="http://good.example/plain">Not https</a> <a href="mailto:a@good.example">Mail</a>
      <a href="/logo.png">Logo</a> <a href="/empty"></a> <a href="https://good.example:x/">Broken</a>
      <script><a href="/hidden">no</a></script>
    """
    head = {"content-type": "text/html"}
    _answer(monkeypatch, httpx.Response(200, headers=head, text=html))
    page = await fetch("https://good.example/")
    assert links_text(page.links) == (
        "Work with us: https://good.example/careers\n"
        "Developer: https://jobs.good.example/dev?id=2"
    )
    many = "".join(f'<a href="/{i}">Page {i}</a>' for i in range(100))
    _answer(monkeypatch, httpx.Response(200, headers=head, text=many))
    assert len((await fetch("https://good.example/")).links) == MAX_LINKS


def _pdf(words: str) -> bytes:
    """A one-page PDF that says ``words`` (a scan when empty)."""
    stream = f"BT /F1 12 Tf 72 720 Td ({words}) Tj ET".encode()
    parts = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        (
            b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R"
            b"/Resources<</Font<</F1 5 0 R>>>>>>"
        ),
        b"<</Length %d>>stream\n%s\nendstream" % (len(stream), stream),
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]
    out, at = b"%PDF-1.4\n", []
    for n, part in enumerate(parts, 1):
        at.append(len(out))
        out += b"%d 0 obj%s endobj\n" % (n, part)
    table = b"".join(b"%010d 00000 n \n" % i for i in at)
    return out + (
        b"xref\n0 6\n0000000000 65535 f \n%strailer<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF"
        % (table, len(out))
    )


async def test_a_pdf_is_read_page_by_page(monkeypatch):
    head = {"content-type": "application/pdf"}
    _answer(
        monkeypatch, httpx.Response(200, headers=head, content=_pdf("Revenue grew"))
    )
    page = await fetch("https://good.example/report.pdf")
    assert (str(page), page.url) == (
        "[page 1]\nRevenue grew",
        "https://good.example/report.pdf",
    )
    # a scan, a broken file and one too big have nothing to give
    for content in (_pdf(""), b"%PDF-broken", b"a" * (MAX_PDF_BYTES + 1)):
        _answer(monkeypatch, httpx.Response(200, headers=head, content=content))
        with pytest.raises(PageUnavailable):
            await fetch("https://good.example/report.pdf")
