"""/api/v1/library (ADR 0058): list filters and cursor, pages once per file hash, the reader
contract, merge suggestions, sanitised saved pages, tenancy."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.storage import LocalStorage, ObjectNotFound
from recruitai.modules.documents import knowledge, library
from recruitai.modules.documents import tasks as documents_tasks
from recruitai.modules.documents.models import DocumentPage

PDF = (Path(__file__).parents[1] / "fixtures" / "cv_sample.pdf").read_bytes()


async def _org(client: httpx.AsyncClient, headers: dict[str, str]) -> UUID:
    return UUID(
        (await client.get("/api/v1/me", headers=headers)).json()["active_org_id"]
    )


@pytest.fixture
def upload_paper(
    task_app, db_session: AsyncSession, fake_storage: LocalStorage, monkeypatch
):
    """Upload the sample PDF as a paper, then run its queued ``extract_pages`` job on the test's
    own session (the queue cannot see uncommitted jobs). Returns (document id, job args)."""

    @asynccontextmanager
    async def same_session() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("recruitai.worker.session_factory", same_session)
    monkeypatch.setattr("recruitai.worker.storage", fake_storage)

    async def run(
        client: httpx.AsyncClient, headers: dict[str, str], data: bytes = PDF
    ):
        resp = await client.post(
            "/api/v1/documents",
            headers=headers,
            data={"kind": "paper"},
            files={"file": ("p.pdf", data, "application/pdf")},
        )
        assert resp.status_code == 200
        doc_id = resp.json()["document_id"]
        job = (
            await db_session.execute(
                text(
                    "SELECT args FROM procrastinate_jobs WHERE args->>'document_id' = :d"
                ),
                {"d": doc_id},
            )
        ).one()
        await documents_tasks.extract_pages(**job.args)
        return doc_id, job.args

    return run


async def _web(db, storage, org, title, url=None, html="<p>x</p>") -> str:
    doc = await library.save_web_page(
        db, storage, org_id=org, uploaded_by=None,
        url=url or f"https://example.test/{uuid4().hex}", title=title, html=html,
    )  # fmt: skip
    return str(doc.id)


async def test_list_filters_and_cursor(
    client: httpx.AsyncClient,
    ada,
    db_session: AsyncSession,
    fake_storage: LocalStorage,
    upload_paper,
):
    org = await _org(client, ada)
    paper, _ = await upload_paper(client, ada)
    webs = [
        await _web(db_session, fake_storage, org, f"Note {i} on Rivers")
        for i in range(3)
    ]
    await client.patch(
        f"/api/v1/library/{webs[0]}", headers=ada, json={"group": "research"}
    )
    await client.patch(
        f"/api/v1/library/{paper}", headers=ada, json={"group": "research"}
    )

    async def ids(**query) -> list[str]:
        resp = await client.get("/api/v1/library", headers=ada, params=query)
        assert resp.status_code == 200
        return [i["id"] for i in resp.json()["items"]]

    assert set(await ids()) == {paper, *webs}
    assert set(await ids(group="research")) == {paper, webs[0]}
    assert await ids(kind="paper") == [paper]
    assert set(await ids(kind="web", q="rivers")) == set(webs)
    assert await ids(q="no such title") == []

    first = (
        await client.get("/api/v1/library", headers=ada, params={"limit": 3})
    ).json()
    assert len(first["items"]) == 3 and first["next"]
    rest = (
        await client.get(
            "/api/v1/library", headers=ada, params={"limit": 3, "cursor": first["next"]}
        )
    ).json()
    assert rest["next"] is None
    assert {i["id"] for i in first["items"] + rest["items"]} == {paper, *webs}
    bad = await client.get("/api/v1/library", headers=ada, params={"cursor": "zz"})
    assert bad.status_code == 422
    too_many = await client.get("/api/v1/library", headers=ada, params={"limit": 51})
    assert too_many.status_code == 422


async def test_pages_stored_once_per_file_hash_and_reader_contract(
    client: httpx.AsyncClient,
    ada,
    db_session: AsyncSession,
    fake_storage: LocalStorage,
    upload_paper,
):
    one, _ = await upload_paper(client, ada)
    two, args = await upload_paper(client, ada)  # a second copy of the file
    await documents_tasks.extract_pages(**args)  # the task may run twice
    stored = await db_session.scalar(select(func.count()).select_from(DocumentPage))
    assert stored == 1  # one page, read once

    body = (await client.get(f"/api/v1/library/{one}/pages", headers=ada)).json()
    page = body["pages"][0]
    assert page["n"] == 1 and page["width"] > 0 and page["text"]
    assert page["boxes"] and all(
        0 <= b["x"] <= 1 and 0 <= b["y"] <= 1 for b in page["boxes"]
    )
    assert body["html"] is None
    assert (await client.get(body["file_url"], headers=ada)).content == PDF
    detail = (await client.get(f"/api/v1/library/{one}", headers=ada)).json()
    assert detail["pages"] == body["pages"] and detail["title"]

    tidy = (await client.get("/api/v1/library/tidy", headers=ada)).json()
    assert len(tidy) == 1 and tidy[0]["reason"] == "same_title"
    assert {tidy[0]["first"]["id"], tidy[0]["second"]["id"]} == {one, two}
    org = await _org(client, ada)
    web = await _web(
        db_session, fake_storage, org, detail["title"]
    )  # same title, other kind
    mixed = next(
        t for t in (await client.get("/api/v1/library/tidy", headers=ada)).json()
        if web in (t["first"]["id"], t["second"]["id"])
    )  # fmt: skip
    refused = await client.post(
        f"/api/v1/library/tidy/{mixed['id']}/accept", headers=ada
    )
    assert refused.status_code == 409 and refused.json()["code"] == "different_kinds"
    assert any(  # the refusal left the suggestion open
        t["id"] == mixed["id"]
        for t in (await client.get("/api/v1/library/tidy", headers=ada)).json()
    )
    broken, args = await upload_paper(client, ada, b"%PDF-1.4 not really a pdf")
    status = (
        await client.get(f"/api/v1/tasks/{args['task_run_id']}", headers=ada)
    ).json()
    assert status["status"] == "failed" and status["error_code"] == "extract_failed"
    assert (await client.get(f"/api/v1/library/{broken}/pages", headers=ada)).json()[
        "pages"
    ] == []


async def test_tidy_accept_merges_and_keeps_both_links_and_dismiss_hides(
    client: httpx.AsyncClient, ada, db_session: AsyncSession, fake_storage: LocalStorage
):
    org = await _org(client, ada)
    old = await _web(
        db_session, fake_storage, org, "The  Same Page!", "https://a.test/1"
    )
    new = await _web(db_session, fake_storage, org, "the same page", "https://b.test/2")
    other = await _web(db_session, fake_storage, org, "Different", "https://c.test/3")
    coll = (
        await client.post(
            "/api/v1/library/collections", headers=ada, json={"name": "Reading"}
        )
    ).json()["id"]
    dup = await client.post(
        "/api/v1/library/collections", headers=ada, json={"name": "Reading"}
    )
    assert dup.status_code == 409
    await client.post(
        f"/api/v1/library/collections/{coll}/items",
        headers=ada,
        json={"document_id": new},
    )

    tidy = (await client.get("/api/v1/library/tidy", headers=ada)).json()
    assert len(tidy) == 1
    merged = await client.post(
        f"/api/v1/library/tidy/{tidy[0]['id']}/accept", headers=ada
    )
    assert merged.json() == {"kept": old}
    again = await client.post(
        f"/api/v1/library/tidy/{tidy[0]['id']}/accept", headers=ada
    )
    assert again.status_code == 404  # a second accept finds the suggestion taken

    kept = (await client.get(f"/api/v1/library/{old}", headers=ada)).json()
    assert sorted(kept["links"]) == ["https://a.test/1", "https://b.test/2"]
    assert kept["collection_ids"] == [coll]
    assert (await client.get(f"/api/v1/library/{new}", headers=ada)).status_code == 404
    assert (await client.get("/api/v1/library/tidy", headers=ada)).json() == []
    colls = (await client.get("/api/v1/library/collections", headers=ada)).json()
    assert colls[0]["count"] == 1

    again = await _web(db_session, fake_storage, org, "Different", "https://d.test/4")
    tidy = (await client.get("/api/v1/library/tidy", headers=ada)).json()
    dismissed = await client.post(
        f"/api/v1/library/tidy/{tidy[0]['id']}/dismiss", headers=ada
    )
    assert dismissed.status_code == 204
    assert (await client.get("/api/v1/library/tidy", headers=ada)).json() == []
    await library.save_web_page(  # the dismissed pair is not suggested a second time
        db_session, fake_storage, org_id=org, uploaded_by=None,
        url="https://c.test/3", title="Different", html="<p>y</p>",
    )  # fmt: skip
    assert len((await client.get("/api/v1/library/tidy", headers=ada)).json()) == 2
    assert other != again


async def test_saved_page_comes_back_sanitised(
    client: httpx.AsyncClient, ada, db_session: AsyncSession, fake_storage: LocalStorage
):
    org = await _org(client, ada)
    hostile = (
        '<p onclick="x()">Hi</p><script>alert(1)</script><iframe src="//e"></iframe>'
    )
    doc = await _web(db_session, fake_storage, org, "Hostile", html=hostile)
    body = (await client.get(f"/api/v1/library/{doc}/pages", headers=ada)).json()
    assert (
        body["html"] == "<p>Hi</p>" and body["pages"] == [] and body["file_url"] is None
    )
    lone = await library.save_web_page(  # a lone surrogate cannot make it fail
        db_session, fake_storage, org_id=org, uploaded_by=None,
        url="https://x.test/\ud800", title="t\ud800", html="<p>a\ud800</p>",
    )  # fmt: skip
    assert lone.title == "t?"
    with pytest.raises(Exception, match="not valid"):
        await library.save_web_page(
            db_session, fake_storage, org_id=org, uploaded_by=None,
            url="javascript:alert(1)", title="x", html="<p>x</p>",
        )  # fmt: skip
    nonpdf = await client.post(
        "/api/v1/documents",
        headers=ada,
        data={"kind": "paper"},
        files={"file": ("p.txt", b"just text", "text/plain")},
    )
    assert nonpdf.status_code == 422


async def test_search_state_of_each_item_and_asking_to_index_again(
    client: httpx.AsyncClient,
    ada,
    bob,
    db_session,
    fake_storage,
    fake_llm,
    upload_paper,
):
    org = await _org(client, ada)
    paper, _ = await upload_paper(client, ada)
    web = await _web(db_session, fake_storage, org, "A page")

    async def states() -> dict[str, str | None]:
        items = (await client.get("/api/v1/library", headers=ada)).json()["items"]
        return {i["id"]: i["search_state"] for i in items}

    assert await states() == {paper: "pending", web: None}
    # its job fails: the paper says so, with the reason, until somebody tries again
    await db_session.execute(
        text("UPDATE task_runs SET status = 'failed', error_code = 'quota_exceeded'")
    )
    url = "/api/v1/library"
    [lost] = (await client.get(f"{url}?state=failed", headers=ada)).json()["items"]
    assert (lost["id"], lost["search_error"]) == (paper, "quota_exceeded")
    assert (await client.get(f"{url}?state=ready", headers=ada)).json()["items"] == []
    counts = (await client.get(f"{url}/index", headers=ada)).json()
    assert counts == {"ready": 0, "pending": 0, "failed": 1, "no_text": 0, "off": 0}
    theirs = (await client.get(f"{url}/index", headers=bob)).json()
    assert set(theirs.values()) == {0}
    assert (await client.get(f"{url}/graph", headers=ada)).json()["status"] == "off"
    again = await client.post(f"/api/v1/library/{paper}/index", headers=ada)
    assert again.status_code == 202
    assert (await states())[paper] == "pending"
    jobs = text(
        "SELECT count(*) FROM procrastinate_jobs WHERE task_name ="
        " 'documents:extract_pages' AND args->>'task_run_id' = :t"
    )
    assert await db_session.scalar(jobs, {"t": again.json()["task_id"]}) == 1
    page = await client.post(f"/api/v1/library/{web}/index", headers=ada)
    assert page.status_code == 404  # only papers are indexed

    await knowledge.index_document(
        db_session, fake_llm, org_id=org, document_id=UUID(paper)
    )
    assert (await states())[paper] == "ready"
    await db_session.execute(text("DELETE FROM knowledge_sources"))
    await db_session.execute(text("UPDATE document_pages SET text = E' \\n'"))
    one = await client.get(f"/api/v1/library/{paper}", headers=ada)
    assert one.json()["search_state"] == "no_text"


async def test_other_org_gets_404_on_every_id_route(
    client: httpx.AsyncClient,
    ada,
    bob,
    upload_paper,
):
    paper, _ = await upload_paper(client, ada)
    twin, _ = await upload_paper(client, ada)
    coll = (
        await client.post(
            "/api/v1/library/collections", headers=ada, json={"name": "Mine"}
        )
    ).json()["id"]
    tidy = (await client.get("/api/v1/library/tidy", headers=ada)).json()[0]["id"]
    assert twin != paper

    base = "/api/v1/library"
    calls = [
        ("GET", f"{base}/{paper}", None),
        ("GET", f"{base}/{paper}/pages", None),
        ("PATCH", f"{base}/{paper}", {"title": "stolen"}),
        ("DELETE", f"{base}/{paper}", None),
        ("POST", f"{base}/{paper}/index", None),
        ("DELETE", f"{base}/collections/{coll}", None),
        ("POST", f"{base}/collections/{coll}/items", {"document_id": paper}),
        ("DELETE", f"{base}/collections/{coll}/items/{paper}", None),
        ("POST", f"{base}/tidy/{tidy}/accept", None),
        ("POST", f"{base}/tidy/{tidy}/dismiss", None),
    ]
    for method, url, body in calls:
        resp = await client.request(method, url, headers=bob, json=body)
        assert resp.status_code == 404, (method, url)
    assert (await client.get(base, headers=bob)).json() == {"items": [], "next": None}
    assert (await client.get(f"{base}/tidy", headers=bob)).json() == []
    assert (await client.get(f"{base}/collections", headers=bob)).json() == []
    # bob's attempts changed nothing for ada
    assert (await client.get(f"{base}/{paper}", headers=ada)).json()[
        "title"
    ] != "stolen"
    assert len((await client.get(f"{base}/tidy", headers=ada)).json()) == 1


async def test_a_deleted_paper_takes_its_file_and_keeps_the_pages_a_copy_still_uses(
    client: httpx.AsyncClient, ada, upload_paper, db_session, fake_storage
):
    paper, _ = await upload_paper(client, ada)
    twin, _ = await upload_paper(client, ada)
    key = await db_session.scalar(
        text("SELECT storage_key FROM documents WHERE id = :d"), {"d": paper}
    )
    base = "/api/v1/library"
    assert (await client.delete(f"{base}/{paper}", headers=ada)).status_code == 204
    assert (await client.get(f"{base}/{paper}", headers=ada)).status_code == 404
    with pytest.raises(ObjectNotFound):
        await fake_storage.get(key)
    kept = await client.get(f"{base}/{twin}/pages", headers=ada)
    assert kept.json()["pages"]  # same file, so the same stored pages

    assert (await client.delete(f"{base}/{twin}", headers=ada)).status_code == 204
    assert await db_session.scalar(text("SELECT count(*) FROM document_pages")) == 0


async def test_the_person_chooses_which_papers_agents_read(
    client: httpx.AsyncClient,
    ada,
    bob,
    db_session,
    fake_storage,
    fake_llm,
    upload_paper,
):
    org = await _org(client, ada)
    first, _ = await upload_paper(client, ada)
    auto = {"index_new_papers": False}
    saved = await client.patch("/api/v1/me/preferences", headers=ada, json=auto)
    assert saved.status_code == 204
    me = (await client.get("/api/v1/me", headers=ada)).json()
    assert me["index_new_papers"] is False
    second, _ = await upload_paper(client, ada)  # arrives off
    web = await _web(db_session, fake_storage, org, "A page")
    made = await client.post(
        "/api/v1/library/collections", headers=ada, json={"name": "Thesis"}
    )
    folder = made.json()["id"]
    for item in (first, second, web):
        await client.post(
            f"/api/v1/library/collections/{folder}/items",
            headers=ada,
            json={"document_id": item},
        )

    async def switch(who=ada, **body: object) -> httpx.Response:
        return await client.post("/api/v1/library/for-agents", headers=who, json=body)

    async def look() -> tuple[dict[str, str | None], tuple[int, int, int]]:
        items = (await client.get("/api/v1/library", headers=ada)).json()["items"]
        url = "/api/v1/library/collections"
        [c] = (await client.get(url, headers=ada)).json()
        states = {i["id"]: i["search_state"] for i in items}
        return states, (c["count"], c["papers"], c["for_agents"])

    async def queued(task: str) -> list[str]:
        rows = await db_session.execute(
            text(
                "SELECT args->>'document_id' FROM procrastinate_jobs WHERE task_name = :t ORDER BY id"
            ),
            {"t": f"documents:{task}"},
        )
        return [r[0] for r in rows]

    assert await look() == (
        {first: "pending", second: "off", web: None},
        (3, 2, 1),
    )
    assert await queued("index_document") == [first]  # nothing paid for the second
    pages = await client.get(f"/api/v1/library/{second}/pages", headers=ada)
    assert pages.json()["pages"]  # still there to read
    retry = await client.post(f"/api/v1/library/{second}/index", headers=ada)
    assert retry.status_code == 404

    await knowledge.index_document(
        db_session, fake_llm, org_id=org, document_id=UUID(first)
    )
    off = await switch(on=False, collection_id=folder)
    assert off.json() == {"changed": 1}  # the other one was off already
    assert (await look())[0] == {first: "off", second: "off", web: None}
    left = await db_session.scalar(text("SELECT count(*) FROM chunks"))
    assert left == 0

    before = len(await queued("extract_pages"))
    on = await switch(on=True, document_ids=[second, web])
    assert on.json() == {"changed": 1}  # a saved page is no paper
    assert (await queued("extract_pages"))[before:] == [second]
    assert (await look())[0] == {first: "off", second: "pending", web: None}

    for wrong in ({}, {"document_ids": [first], "collection_id": folder}):
        assert (await switch(on=True, **wrong)).status_code == 422
    await _org(client, bob)
    for target in ({"document_ids": [first]}, {"collection_id": folder}):
        assert (await switch(bob, on=True, **target)).status_code == 404
    assert (await look())[0][first] == "off"
