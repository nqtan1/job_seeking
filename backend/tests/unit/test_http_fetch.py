"""The one outside fetch (ADR 0032): refuses what it must, caps what it reads."""

import asyncio
import socket

import httpx
import pytest

from recruitai.core.http_fetch import MAX_TEXT, fetch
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
