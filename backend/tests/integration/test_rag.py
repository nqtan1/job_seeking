"""The app against the real GraphRAG service (ADR 0078): a process of its own project, on its own
database, with the models played locally. What the two disagree on fails here, not on the server."""

import dataclasses
import json
import os
import socket
import subprocess
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import UUID, uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.config import Settings, get_settings
from recruitai.core import tools as registry
from recruitai.core.storage import LocalStorage
from recruitai.modules.agents import tool_settings
from recruitai.modules.documents import knowledge, library, rag
from recruitai.modules.documents import service as documents
from recruitai.modules.documents import tasks as documents_tasks
from recruitai.modules.documents import tools as library_tools
from recruitai.modules.documents.library_schemas import ForAgentsIn
from recruitai.modules.privacy import service as privacy
from tests.integration.test_knowledge import _paper, _tenant

SERVICE = Path(__file__).parents[3] / "rag"
LAB = "Marie Curie directs the Radium Institute."
METHOD = "In 1901 the Radium Institute published about brachytherapy."
OWN_SERVER = "https://own.example/v1"


@pytest.fixture(scope="module")
def service(test_database_url: URL) -> Iterator[str]:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    # named after this run's test database, so parallel runs never share it
    url = test_database_url.set(
        drivername="postgresql", database=f"{test_database_url.database}_rag"
    ).render_as_string(hide_password=False)
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}
    process = subprocess.Popen(
        ["uv", "run", "--locked", "python", "-m", "tests.serve", str(port)],
        cwd=SERVICE,
        env={**env, "ENV": "local", "DATABASE_URL": url},
    )
    base = f"http://127.0.0.1:{port}"
    try:
        with httpx.Client(transport=httpx.HTTPTransport(retries=8)) as client:
            assert client.get(f"{base}/health", timeout=60).status_code == 200
        yield base
    finally:
        process.terminate()
        process.wait(timeout=10)


@pytest.fixture
def on(service: str, monkeypatch: pytest.MonkeyPatch) -> str:
    monkeypatch.setattr(get_settings(), "rag_url", service)
    monkeypatch.setattr(get_settings(), "rag_search", True)
    return service


@pytest.fixture(autouse=True)
async def _worker_on_the_test_session(
    db_session: AsyncSession, task_app, monkeypatch: pytest.MonkeyPatch
) -> None:
    @asynccontextmanager
    async def same_session() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("recruitai.worker.session_factory", same_session)


async def _person(db: AsyncSession) -> tuple[UUID, UUID]:
    """Owns the library, with a checked e-mail: anyone else has five AI calls a day, too few to
    build a graph."""
    org, user = await _tenant(db)
    await db.execute(
        text("UPDATE users SET email_verified = true WHERE id = :u"), {"u": user}
    )
    await db.execute(
        text(
            "INSERT INTO memberships (id, org_id, user_id, role)"
            " VALUES (gen_random_uuid(), :o, :u, 'owner')"
        ),
        {"o": org, "u": user},
    )
    return org, user


async def _jobs(db: AsyncSession, org: UUID) -> list[tuple[dict, object, int]]:
    rows = await db.execute(
        text(
            "SELECT args, scheduled_at, priority FROM procrastinate_jobs"
            " WHERE task_name = 'documents:rag_sync' AND args->>'org_id' = :o ORDER BY id"
        ),
        {"o": str(org)},
    )
    return [(a, at, p) for a, at, p in rows]


async def _work(db: AsyncSession, org: UUID, ran: int = 0) -> list[tuple]:
    """What the worker does with the library's jobs, until none is due; those left for later."""
    end = ran + 30
    while True:
        jobs = await _jobs(db, org)
        if len(jobs) == ran or jobs[ran][1] is not None:
            return jobs[ran:]
        await documents_tasks.rag_sync(**jobs[ran][0])
        ran += 1
        assert ran < end, "the chain of jobs does not end"


async def _ask(db, llm, org, user, query: str, *scope: UUID) -> dict[str, str]:
    call = registry.Call(
        db, llm, org, user, None, {"query": query}, scope=tuple(map(str, scope))
    )
    return await registry.handler("knowledge_search")(call)


def _ids(out: dict[str, str]) -> set[str]:
    return {r["document_id"] for r in json.loads(out["results"])}


async def _calls(db: AsyncSession, org: UUID) -> list[tuple[str, str, int, int]]:
    rows = await db.execute(
        text(
            "SELECT feature, model, input_tokens, units FROM ai_calls"
            " WHERE org_id = :o AND status = 'ok' ORDER BY created_at, id"
        ),
        {"o": org},
    )
    return [tuple(r) for r in rows]


async def test_an_old_library_moves_over_by_itself_and_answers_across_papers(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, fake_storage: LocalStorage, on
):
    org, user = await _person(db_session)
    other, them = await _person(db_session)
    lab = await _paper(db_session, org, user, LAB)
    method = await _paper(db_session, org, user, "Cover", METHOD)
    theirs = await _paper(db_session, other, them, LAB)
    for doc in (lab, method):  # uploaded before the service existed
        await knowledge.index_document(
            db_session, fake_llm, org_id=org, document_id=doc
        )

    async def graph(who: UUID = org, by: UUID = user) -> tuple[str, int, set[UUID]]:
        g = await library.graph_status(db_session, org_id=who, user_id=by)
        return g.status, g.papers, set(g.done)

    assert await graph() == ("idle", 2, set())
    await library.build_graph(db_session, org_id=org)
    assert (await graph())[0] == "building"
    await db_session.execute(text("DELETE FROM procrastinate_jobs"))
    await db_session.execute(text("DELETE FROM task_runs"))
    # the first question is answered by the old index, and starts the move
    out = await _ask(db_session, fake_llm, org, user, "Marie Curie")
    assert _ids(out) == {str(lab), str(method)} and "connections" not in out
    await _ask(db_session, fake_llm, org, user, "Marie Curie")
    assert len(await _jobs(db_session, org)) == 1  # asked twice, queued once
    assert (await _jobs(db_session, org))[0][2] < 0  # behind what people wait for
    assert await _work(db_session, org) == []
    await rag.queue_sync(db_session, org_id=other)
    await _work(db_session, other)

    assert await graph() == ("done", 2, {lab, method})
    assert await graph(other, them) == ("done", 1, {theirs})
    before = len(fake_llm.embed_calls)
    out = await _ask(db_session, fake_llm, org, user, "Who is Marie Curie?")
    assert _ids(out) == {str(lab), str(method)}
    assert len(fake_llm.embed_calls) == before  # the old index had nothing to do
    facts = {(c["fact"], c["document_id"]) for c in json.loads(out["connections"])}
    assert ("Marie Curie · directs · Radium Institute", str(lab)) in facts
    assert str(theirs) not in str(out)
    # a work's papers are the only ones read
    assert _ids(await _ask(db_session, fake_llm, org, user, "Curie", method)) == {
        str(method)
    }
    # every call is on the meter, under the model that did it
    used = await _calls(db_session, org)
    assert ("rag_index", "gemini-3.5-flash-lite", 100) in [c[:3] for c in used]
    assert used[-1][:2] == ("rag_search", "gemini-embedding-001") and used[-1][2] > 0

    # switched off: not found at once, the agent is told, and the service forgets it
    switch = ForAgentsIn(on=False, document_ids=[method])
    await library.set_for_agents(db_session, org_id=org, body=switch)
    out = await _ask(db_session, fake_llm, org, user, "brachytherapy")
    assert _ids(out) == {str(lab)} and "switched off" in out["not_searchable"]
    await documents_tasks.rag_sync(**(await _jobs(db_session, org))[-1][0])
    held = (await rag.export(org))["knowledge_graph"]
    assert {g["document_id"] for g in held} == {str(lab)}
    # and on again: the pages are still here, so it comes back
    switch = ForAgentsIn(on=True, document_ids=[method])
    await library.set_for_agents(db_session, org_id=org, body=switch)
    ran = len(await _jobs(db_session, org))
    await library.extract_pages(
        db_session, fake_storage, org_id=org, document_id=method
    )
    assert await _work(db_session, org, ran=ran) == []
    assert _ids(await _ask(db_session, fake_llm, org, user, "brachytherapy")) == {
        str(lab), str(method),
    }  # fmt: skip

    # the export holds what the graph says; deleting takes it out there too
    archive = await documents.export_data(db_session, org_id=org)
    assert {g["name"] for g in archive["knowledge_graph"]} >= {"Marie Curie"}
    await fake_storage.put(f"k-{lab}", b"x")
    await library.delete_item(db_session, fake_storage, org_id=org, doc_id=lab)
    # before the job runs, the paper is already never quoted
    assert _ids(await _ask(db_session, fake_llm, org, user, "Marie Curie")) == {
        str(method)
    }
    for args, _, _ in (await _jobs(db_session, org))[-1:]:
        await documents_tasks.rag_sync(**args)
    kept = (await rag.export(org))["knowledge_graph"]
    assert {g["document_id"] for g in kept} == {str(method)}

    async def no_identity() -> None: ...

    await privacy.delete_account(
        db_session, fake_storage, user_id=user, delete_identity=no_identity
    )
    assert (await rag.export(org))["knowledge_graph"] == []
    assert (await rag.export(other))["knowledge_graph"] != []


async def test_the_graph_leaves_half_the_day_and_an_outage_changes_nothing_for_agents(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, on, monkeypatch
):
    org, user = await _person(db_session)
    doc = await _paper(db_session, org, user, LAB)
    await knowledge.index_document(db_session, fake_llm, org_id=org, document_id=doc)

    settings = get_settings()
    with monkeypatch.context() as small:
        small.setattr(settings, "ai_daily_quota_per_user", 2)
        await rag.queue_sync(db_session, org_id=org)
        [(args, at, _)] = await _work(db_session, org)  # searchable; the graph waits
        assert at.date() == rag.tomorrow().date() and args["tries"] == 0
        assert [c[0] for c in await _calls(db_session, org)] == ["rag_index"]
        g = await library.graph_status(db_session, org_id=org, user_id=user)
        assert (g.status, g.papers, g.done) == ("tomorrow", 1, [])
        small.setattr(settings, "ai_daily_quota_per_user", 1)
        await _paper(db_session, org, user, METHOD)
        await documents_tasks.rag_sync(**args)  # refused by the meter: tomorrow too
        assert (await _jobs(db_session, org))[-1][1] is not None
        assert len(await _calls(db_session, org)) == 1

    monkeypatch.setattr(settings, "rag_url", "http://127.0.0.1:9")  # nobody there
    g = await library.graph_status(db_session, org_id=org, user_id=user)
    assert g.status == "unavailable"
    out = await _ask(db_session, fake_llm, org, user, "Marie Curie")
    assert _ids(out) == {str(doc)} and "connections" not in out
    await documents_tasks.rag_sync(str(uuid4()), str(org), tries=3)
    args, at, _ = (await _jobs(db_session, org))[-1]
    assert args["tries"] == 4 and at is not None  # in an hour
    count = len(await _jobs(db_session, org))
    await documents_tasks.rag_sync(str(uuid4()), str(org), tries=rag.MAX_TRIES)
    assert len(await _jobs(db_session, org)) == count  # not for ever

    monkeypatch.setattr(settings, "rag_url", None)
    await rag.queue_sync(db_session, org_id=org)
    assert len(await _jobs(db_session, org)) == count  # switched off: no trace
    with pytest.raises(ValidationError, match="RAG_URL"):
        Settings(rag_search=True)  # type: ignore[call-arg]


async def test_a_persons_own_model_is_used_and_weighs_nothing(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, on, monkeypatch
):
    monkeypatch.setattr(get_settings(), "rag_model_servers", [OWN_SERVER])
    tool = dataclasses.replace(
        registry.get("knowledge_search"), settings=library_tools._settings()
    )
    monkeypatch.setitem(registry._TOOLS, tool.id, tool)
    org, user = await _person(db_session)
    doc = await _paper(db_session, org, user, LAB)
    await tool_settings.write(
        db_session, org_id=org, tool_id=tool.id,
        values={
            "model_server": OWN_SERVER, "model_key": "sk-person",
            "embed_model": "bge", "extract_model": "llama",
        },
    )  # fmt: skip
    await rag.queue_sync(db_session, org_id=org)
    await _work(db_session, org)
    assert _ids(await _ask(db_session, fake_llm, org, user, "Curie")) == {str(doc)}
    used = await _calls(db_session, org)
    assert [(f, m) for f, m, _, _ in used] == [
        ("rag_index", "bge"), ("rag_index", "llama"), ("rag_search", "bge"),
    ]  # fmt: skip
    assert all(tokens > 0 and units == 0 for _, _, tokens, units in used)

    # back to ours: the paper is read again, the question still answered meanwhile
    await tool_settings.write(
        db_session, org_id=org, tool_id=tool.id, values={"embed_model": ""}
    )
    await knowledge.index_document(db_session, fake_llm, org_id=org, document_id=doc)
    assert _ids(await _ask(db_session, fake_llm, org, user, "Curie")) == {str(doc)}
    await _work(db_session, org)
    assert (await _calls(db_session, org))[-1][1] == "gemini-embedding-001"
