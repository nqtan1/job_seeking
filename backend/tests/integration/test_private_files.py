"""A file leaves the app only for its signed-in owner: no address opens it for anyone else, whatever
screen it came from."""

from pathlib import Path

import httpx
import pytest

import recruitai
from tests.integration.test_chat_files import CHAT, _upload
from tests.integration.test_flow_plans import _new_chat
from tests.unit.test_chat_filetext import picture

DOCS = "/api/v1/documents"


async def _document(client: httpx.AsyncClient, who: dict[str, str]) -> str:
    form = {"file": ("notes.txt", b"private words", "text/plain")}
    r = await client.post(DOCS, headers=who, data={"kind": "attachment"}, files=form)
    assert r.status_code == 200, r.text
    doc = await client.get(f"{DOCS}/{r.json()['document_id']}", headers=who)
    return doc.json()["download_url"]


async def _chat_file(client: httpx.AsyncClient, who: dict[str, str]) -> str:
    chat = await _new_chat(client, who)
    file = await _upload(client, who, chat, "photo.png", picture())
    r = await client.get(f"{CHAT}/{chat}/files/{file['id']}", headers=who)
    return r.json()["url"]


async def _work_file(client: httpx.AsyncClient, who: dict[str, str]) -> str:
    work = (await client.post("/api/v1/works", headers=who, json={"title": "W"})).json()
    base = f"/api/v1/works/{work['id']}/files"
    form = {"file": ("photo.png", picture(), "image/png")}
    file = (await client.post(base, headers=who, files=form)).json()
    r = await client.get(f"{base}/{file['id']}", headers=who)
    return r.json()["url"]


async def _signature(client: httpx.AsyncClient, who: dict[str, str]) -> str:
    form = {"file": ("s.png", picture(), "image/png")}
    r = await client.put("/api/v1/signature", headers=who, files=form)
    assert r.status_code == 200, r.text
    return r.json()["url"]


@pytest.mark.parametrize("made", [_document, _chat_file, _work_file, _signature])
async def test_a_file_opens_for_its_signed_in_owner_only(
    client: httpx.AsyncClient, ada, bob, made
):
    url = await made(client, ada)

    mine = await client.get(url, headers=ada)
    assert mine.status_code == 200 and mine.content
    assert mine.headers["cache-control"] == "private, no-store"
    assert mine.headers["x-content-type-options"] == "nosniff"
    assert mine.headers["content-disposition"] == "attachment"
    # the address alone, as in another browser; then someone else's account
    assert (await client.get(url)).status_code == 401
    assert (await client.get(url, headers=bob)).status_code == 404


def test_no_code_makes_a_link_that_works_without_the_sign_in():
    src = Path(recruitai.__file__).parent
    for file in src.rglob("*.py"):
        text = file.read_text()
        assert "generate_signed_url" not in text and "signed_url(" not in text, file
        assert "make_public" not in text, file
