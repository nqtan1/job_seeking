"""The knowledge index of the library (ADR 0058): a file is embedded once, a new chunker version
builds beside the old index until the switch, search stays inside one org (query and RLS)."""

import importlib
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.core import tools as registry
from recruitai.core.db import bind_org
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.storage import LocalStorage
from recruitai.modules.documents import knowledge, library, service
from recruitai.modules.documents import library_repository as pages_repo
from recruitai.modules.documents import tasks as documents_tasks
from recruitai.modules.documents.library_schemas import ForAgentsIn

importlib.import_module("recruitai.packs")  # registers every tool
PDF = (Path(__file__).parents[1] / "fixtures" / "cv_sample.pdf").read_bytes()
SALMON = "Salmon swim up cold rivers to spawn. " * 120  # ~840 words: two chunks
TAX = "Value added tax applies to most goods sold in the union. " * 40


async def _tenant(db: AsyncSession) -> tuple[UUID, UUID]:
    org, user = uuid4(), uuid4()
    await db.execute(
        text("INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"),
        {"i": org},
    )
    await db.execute(
        text("INSERT INTO users (id, firebase_uid, email) VALUES (:i, :f, :e)"),
        {"i": user, "f": f"fb-{user}", "e": f"{user}@example.test"},
    )
    return org, user


async def _paper(db: AsyncSession, org: UUID, user: UUID, *pages: str) -> UUID:
    """A paper whose pages are already read (what ``extract_pages`` leaves behind)."""
    doc, sha = uuid4(), uuid4().hex * 2
    await db.execute(
        text(
            "INSERT INTO documents (id, org_id, kind, storage_key, mime, size, sha256, uploaded_by)"
            " VALUES (:i, :o, 'paper', :k, 'application/pdf', 1, :h, :u)"
        ),
        {"i": doc, "o": org, "k": f"k-{doc}", "h": sha, "u": user},
    )
    page = {"width": 1.0, "height": 1.0, "boxes": []}
    await pages_repo.add_pages(
        db,
        org_id=org,
        sha256=sha,
        pages=[{**page, "n": n, "text": t} for n, t in enumerate(pages, 1)],
    )
    return doc


async def _rows(db: AsyncSession, org: UUID, version: int | None = None) -> int:
    await bind_org(db, org)
    sql = "SELECT count(*) FROM chunks WHERE org_id = :o"
    if version is not None:
        sql += f" AND chunker_version = {version}"
    return (await db.execute(text(sql), {"o": org})).scalar_one()


async def test_same_file_twice_is_embedded_once_and_the_task_may_run_twice(
    db_session: AsyncSession,
    fake_storage: LocalStorage,
    fake_llm: FakeLLMGateway,
    task_app,
    monkeypatch: pytest.MonkeyPatch,
):
    @asynccontextmanager
    async def same_session() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("recruitai.worker.session_factory", same_session)
    monkeypatch.setattr(
        "recruitai.ai.dependencies.build_llm_gateway", lambda *a, **k: fake_llm
    )
    org, user = await _tenant(db_session)
    jobs = []
    for _ in range(2):  # the same PDF uploaded twice: two items, one file hash
        doc = await service.upload(
            db_session,
            fake_storage,
            org_id=org,
            uploaded_by=user,
            kind="paper",
            data=PDF,
        )
        await library.extract_pages(
            db_session, fake_storage, org_id=org, document_id=doc.id
        )
        # the pages being ready queued the item for the index
        jobs.append(
            (
                await db_session.execute(
                    text(
                        "SELECT args FROM procrastinate_jobs WHERE task_name ="
                        " 'documents:index_document' AND args->>'document_id' = :d"
                    ),
                    {"d": str(doc.id)},
                )
            ).scalar_one()
        )
    for args in (*jobs, jobs[0]):  # and a job may run twice
        await documents_tasks.index_document(**args)

    assert len(fake_llm.embed_calls) == 1  # the second copy reused the vectors
    by_doc = await db_session.execute(
        text("SELECT document_id, count(*) FROM chunks GROUP BY document_id")
    )
    assert sorted(n for _, n in by_doc) == [1, 1]


async def test_new_chunker_version_builds_beside_the_old_index_until_the_switch(
    db_session: AsyncSession,
    fake_llm: FakeLLMGateway,
    task_app,
    monkeypatch: pytest.MonkeyPatch,
):
    org, user = await _tenant(db_session)
    first = await _paper(db_session, org, user, SALMON)
    second = await _paper(db_session, org, user, TAX)
    for doc in (first, second):
        await knowledge.index_document(
            db_session, fake_llm, org_id=org, document_id=doc
        )
    old = await _rows(db_session, org, 1)
    assert old == 3

    monkeypatch.setattr(knowledge, "CHUNKER_VERSION", 2)
    await knowledge.index_document(db_session, fake_llm, org_id=org, document_id=first)
    assert await _rows(db_session, org, 2) == 2  # new rows for the first item...
    assert (
        await _rows(db_session, org, 1) == old
    )  # ...beside the old index, which serves
    hits = await knowledge.search(
        db_session, fake_llm, org_id=org, query="value added tax", k=1
    )
    assert [h.document_id for h in hits] == [second]  # only on the old index so far
    queued = await db_session.execute(
        text(
            "SELECT args->>'document_id' FROM procrastinate_jobs"
            " WHERE task_name = 'documents:index_document' AND args->>'org_id' = :o"
        ),
        {"o": str(org)},
    )
    assert str(second) in queued.scalars().all()  # the rebuild goes on by itself

    await knowledge.index_document(db_session, fake_llm, org_id=org, document_id=second)
    assert await _rows(db_session, org, 1) == 0  # switched: the old index is gone
    assert await _rows(db_session, org, 2) == old
    assert len(fake_llm.embed_calls) == 3  # same texts, same model: no new embedding


async def test_a_paper_whose_indexing_failed_is_reported_then_caught_up_after_the_next_success(
    db_session: AsyncSession,
    fake_llm: FakeLLMGateway,
    task_app,
    monkeypatch: pytest.MonkeyPatch,
):
    @asynccontextmanager
    async def same_session() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("recruitai.worker.session_factory", same_session)
    monkeypatch.setattr(
        "recruitai.ai.dependencies.build_llm_gateway", lambda *a, **k: fake_llm
    )
    org, user = await _tenant(db_session)
    lost = await _paper(db_session, org, user, SALMON)
    scan = await _paper(db_session, org, user, " \n ")  # no text: never queued
    fresh = await _paper(db_session, org, user, TAX)
    await db_session.commit()

    async def queued() -> list[str]:
        rows = await db_session.execute(
            text(
                "SELECT args->>'document_id' FROM procrastinate_jobs WHERE task_name ="
                " 'documents:index_document' AND args->>'org_id' = :o ORDER BY id"
            ),
            {"o": str(org)},
        )
        return list(rows.scalars())

    async def run(doc: UUID) -> None:
        await documents_tasks.index_document(str(uuid4()), str(org), str(doc))

    async def note(*scope: UUID) -> str:
        call = registry.Call(
            db_session, fake_llm, org, user, None, {"query": "salmon"},
            scope=tuple(map(str, scope)),
        )  # fmt: skip
        out = await registry.handler("knowledge_search")(call)
        return out["not_searchable"]

    async def down(*a: object, **k: object) -> list[list[float]]:
        raise UpstreamUnavailable("down")

    with monkeypatch.context() as broken:
        broken.setattr(fake_llm, "embed", down)
        await run(lost)
    assert await queued() == []  # a failure queues nothing: no loop, no quota spent
    assert (await note()).startswith("3 paper(s)")  # not "the library is empty"

    await run(fresh)
    assert await queued() == [str(lost)]
    await run(lost)
    await run(lost)  # a second copy of the job
    await run(scan)
    assert await queued() == [str(lost)]  # nothing left to catch up: the chain ends
    assert (await note()).startswith("1 paper(s)")  # the scan
    assert await note(lost, fresh) == ""  # outside the work's papers: not its business


async def test_search_finds_the_closest_passage_of_its_own_org_only(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, task_app
):
    mine, me = await _tenant(db_session)
    theirs, them = await _tenant(db_session)
    salmon = await _paper(db_session, mine, me, SALMON)
    tax = await _paper(db_session, mine, me, TAX)
    await _paper(db_session, theirs, them, SALMON + " cold rivers")
    for org in (mine, theirs):
        await bind_org(db_session, org)
        ids = await db_session.execute(
            text("SELECT id FROM documents WHERE org_id = :o"), {"o": org}
        )
        for doc in ids.scalars().all():
            await knowledge.index_document(
                db_session, fake_llm, org_id=org, document_id=doc
            )

    out = await registry.handler("knowledge_search")(
        registry.Call(
            db_session,
            fake_llm,
            mine,
            me,
            None,
            {"query": "salmon in cold rivers", "k": "9"},
        )
    )
    results = json.loads(out["results"])
    assert len(results) == 3  # every chunk of this org (k is 9), none of the other's
    assert {r["document_id"] for r in results} == {str(salmon), str(tax)}
    assert results[0]["document_id"] == str(salmon) and results[0]["page"] == 1

    # a work's scope (carried by the call) limits the search to its papers
    scoped = await registry.handler("knowledge_search")(
        registry.Call(
            db_session, fake_llm, mine, me, None,
            {"query": "salmon in cold rivers", "k": "9"}, scope=(str(tax),),
        )
    )  # fmt: skip
    assert {r["document_id"] for r in json.loads(scoped["results"])} == {str(tax)}
    # an empty, deleted or foreign collection finds nothing: never the whole library
    empty = await library.create_collection(db_session, org_id=mine, name="Empty")
    foreign = await library.create_collection(db_session, org_id=theirs, name="Theirs")
    for place in (empty.id, foreign.id, uuid4()):
        none = await registry.handler("knowledge_search")(
            registry.Call(
                db_session, fake_llm, mine, me, None, {"query": "salmon"}, scope=(str(place),)
            )
        )  # fmt: skip
        assert none["results"] == "[]" and "Theirs" not in none["searched_in"]

    # row-level security as a role that is not the table owner: only the bound org's rows
    await db_session.execute(text("CREATE ROLE rls_knowledge_test NOSUPERUSER"))
    await db_session.execute(text("GRANT USAGE ON SCHEMA public TO rls_knowledge_test"))
    await db_session.execute(
        text("GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_knowledge_test")
    )
    await db_session.execute(text("SET LOCAL ROLE rls_knowledge_test"))
    db_session.info.clear()
    await db_session.execute(text("SELECT set_config('app.org_id', '', true)"))
    tables = ("chunks", "knowledge_sources")
    for table in tables:  # nothing bound: nothing visible
        count = text(f"SELECT count(*) FROM {table}")
        assert (await db_session.execute(count)).scalar_one() == 0
    await bind_org(db_session, theirs)
    for table in tables:  # no WHERE: still only the bound org
        other = text(f"SELECT count(*) FROM {table} WHERE org_id <> :o")
        assert (await db_session.execute(other, {"o": theirs})).scalar_one() == 0
        mine_too = text(f"SELECT count(*) FROM {table}")
        assert (await db_session.execute(mine_too)).scalar_one() >= 1


async def test_a_paper_switched_off_while_it_is_embedded_stays_out(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, monkeypatch: pytest.MonkeyPatch
):
    org, user = await _tenant(db_session)
    doc = await _paper(db_session, org, user, "Sea water wears blades down.")
    embed = fake_llm.embed

    async def switched_off_meanwhile(texts: list[str], **kwargs: object):
        body = ForAgentsIn(on=False, document_ids=[doc])
        await library.set_for_agents(db_session, org_id=org, body=body)
        return await embed(texts, **kwargs)

    monkeypatch.setattr(fake_llm, "embed", switched_off_meanwhile)
    await knowledge.index_document(db_session, fake_llm, org_id=org, document_id=doc)
    assert len(fake_llm.embed_calls) == 1 and await _rows(db_session, org) == 0
    # and it is no "not searchable yet": the person wants it so
    assert await knowledge.count_unsearchable(db_session, org_id=org) == (0, 1)
