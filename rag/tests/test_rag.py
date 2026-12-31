"""The service over HTTP on a real Postgres, logged in as a plain role (row-level security applies);
the models' servers are played by ``fake_vendor``."""

import time
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from rag import auth
from rag.models import EMBED_DIM, Models, Target
from rag.settings import Settings, get_settings
from rag.text import chunk, contains, norm

SALMON = "Salmon swim up cold rivers to spawn. " * 120  # ~840 words: two passages
OWN = {
    "base_url": "https://own.example/v1",
    "api_key": "sk-person",
    "embed_model": "bge",
    "rerank_model": "bge-rank",
    "extract_model": "llama",
}


async def ask(api: httpx.AsyncClient, org, docs, query, **extra):
    body = {"query": query, "k": 3, "document_ids": [str(d) for d in docs], **extra}
    r = await api.post(f"/v1/orgs/{org}/search", json=body)
    assert r.status_code == 200, r.text
    return r.json()


async def test_the_graph_finds_the_paper_that_shares_no_word_with_the_question(
    api, vendor, index, monkeypatch
):
    org, lab, method, noise = (uuid4() for _ in range(4))
    vendor.facts = {
        "Marie Curie directs the Radium Institute": (
            "Marie Curie", "directs", "Radium Institute",
        ),
        "the Radium Institute published about brachytherapy": (
            "Radium Institute", "published", "brachytherapy",
        ),
        "brachytherapy treats tumours": ("brachytherapy", "treats", "made-up name"),
    }  # fmt: skip
    await index(org, lab, "Marie Curie directs the Radium Institute.")
    steps = await index(
        org, method, "Intro.",
        "In 1901 the Radium Institute published about brachytherapy. brachytherapy treats tumours.",
    )  # fmt: skip
    for _ in range(3):
        await index(org, uuid4(), "Value added tax applies to goods.")
    await index(org, noise, SALMON)
    # vectors first (searchable), then the graph, each step with what it cost
    assert [(s["ready"], s["done"]) for s in steps] == [(True, False), (True, True)]
    assert steps[1]["usage"] == {
        "model": "gemini-3.5-flash-lite", "input": 100, "output": 15, "own": False,
    }  # fmt: skip

    # one passage by meaning and by words, so a second paper can only come through the graph
    monkeypatch.setattr("rag.search.NEAREST", 1)
    vendor.fail = {":rank": 500}  # the order is then the search's own
    got = await ask(api, org, [lab, method, noise], "Who is Marie Curie?")
    assert got["hits"][0]["document_id"] == str(lab) and not got["reranked"]
    found = {h["document_id"]: h["via"] for h in got["hits"]}
    assert found == {str(lab): "match", str(method): "graph"}
    facts = {(f["source"], f["relation"], f["target"]) for f in got["facts"]}
    assert ("Marie Curie", "directs", "Radium Institute") in facts
    assert "made-up name" not in str(got)  # not in the passage: dropped by code

    vendor.fail = {}
    got = await ask(api, org, [lab, method, noise], "brachytherapy tumours")
    assert got["reranked"] and got["hits"][0]["document_id"] == str(method)
    assert got["hits"][0]["page"] == 1 and got["missing"] == []
    # a question is not embedded like a document
    tasks = [b["instances"][0]["task_type"] for b in vendor.sent(":predict")]
    assert (tasks[0], tasks[-1]) == ("RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY")

    # a paper left out of the question is neither read, nor walked through, nor quoted
    got = await ask(api, org, [lab, noise], "Marie Curie Radium Institute")
    assert str(method) not in str(got)


async def test_one_library_never_shows_in_another_and_deleting_leaves_nothing(
    api, vendor, index
):
    mine, theirs, doc, other, their_doc = (uuid4() for _ in range(5))
    vendor.facts = {"Ada wrote Notes": ("Ada", "wrote", "Notes")}
    await index(mine, doc, "Ada wrote Notes.")
    await index(mine, other, "Ada wrote Notes. And more.")
    await index(theirs, their_doc, "Ada wrote Notes. Private diary.")

    got = await ask(api, mine, [doc, other, their_doc], "Ada diary")
    assert "diary" not in str(got["hits"]) and got["missing"] == [str(their_doc)]
    assert str(their_doc) not in str(got["facts"])
    # someone else's paper cannot be advanced or deleted from another library
    url = f"/v1/orgs/{mine}/documents/{their_doc}"
    assert (await api.post(f"{url}/advance", json={})).status_code == 404
    assert (await api.delete(url)).status_code == 204

    async def graph(org) -> list:
        return (await api.get(f"/v1/orgs/{org}/graph")).json()

    assert len(await graph(theirs)) == 3  # two names, one relation
    await api.delete(f"/v1/orgs/{mine}/documents/{doc}")
    assert {g["document_id"] for g in await graph(mine)} == {str(other)}
    await api.delete(f"/v1/orgs/{mine}")
    assert await graph(mine) == []
    assert (await api.post(f"/v1/orgs/{mine}/status", json={})).json() == []
    assert len(await graph(theirs)) == 3


async def test_failures_lose_one_slice_and_nothing_is_paid_twice(api, vendor, index):
    org, doc = uuid4(), uuid4()
    url = f"/v1/orgs/{org}/documents/{doc}"
    page = {"version": "v1", "pages": [{"n": 1, "text": SALMON}, {"n": 2, "text": ""}]}
    assert (await api.put(url, json=page)).json() == {"passages": 2}
    got = await ask(api, org, [doc], "salmon")  # by its words, before any model call
    assert got["hits"] and got["missing"] == [str(doc)]

    vendor.fail = {":predict": 503}
    down = await api.post(f"{url}/advance", json={})
    assert (down.status_code, down.json()) == (503, {"code": "model_unavailable"})
    vendor.fail = {":generateContent": 503}
    assert (await api.post(f"{url}/advance", json={})).json()["ready"]
    assert (await api.post(f"{url}/advance", json={})).status_code == 503
    [state] = (await api.post(f"/v1/orgs/{org}/status", json={})).json()
    assert state == {"id": str(doc), "version": "v1", "ready": True, "done": False}

    # an answer cut short: each passage is tried alone once, then left out for good
    vendor.fail, vendor.garble = {}, "Salmon"
    vendor.requests.clear()
    last = (await api.post(f"{url}/advance", json={})).json()
    assert last["done"] and last["usage"]["input"] == 300  # all three calls were billed
    assert len(vendor.sent(":generateContent")) == 3
    vendor.requests.clear()
    await api.put(url, json=page)  # the same paper sent again
    assert (await api.post(f"{url}/advance", json={})).json()["done"]
    assert vendor.requests == []

    vendor.fail = {"googleapis": 503}  # every model is down
    got = await ask(api, org, [doc], "cold rivers")
    assert got["hits"] and not got["reranked"]


async def test_a_persons_own_models_are_used_only_on_allowed_servers(
    api, vendor, index
):
    org, doc = uuid4(), uuid4()
    vendor.facts = {"Ada wrote Notes": ("Ada", "wrote", "Notes")}
    await index(org, doc, "Ada wrote Notes.")
    vendor.requests.clear()
    [state] = (await api.post(f"/v1/orgs/{org}/status", json={"models": OWN})).json()
    assert not state["ready"]  # another model: the vectors are made again, not mixed
    [step] = await index(org, doc, "Ada wrote Notes.", own=OWN)
    assert step["usage"] == {"model": "bge", "input": 7, "output": 0, "own": True}
    got = await ask(api, org, [doc], "Ada", models=OWN)
    assert got["hits"] and got["reranked"] and got["missing"] == []
    assert {httpx.URL(u).host for u, _, _ in vendor.requests} == {"own.example"}
    assert {h["authorization"] for _, _, h in vendor.requests} == {"Bearer sk-person"}

    vendor.requests.clear()
    for bad in (
        "http://169.254.169.254/v1",
        "https://own.example.evil.test/v1",
        "https://own.example@evil.test/v1",
        "http://own.example/v1",
    ):
        r = await api.post(
            "/v1/embed", json={"texts": ["x"], "models": {**OWN, "base_url": bad}}
        )
        assert (r.status_code, r.json()) == (422, {"code": "model_not_allowed"}), bad
    assert vendor.requests == []


async def test_embed_and_rerank_alone_and_errors_repeat_nothing(api, vendor):
    r = (await api.post("/v1/embed", json={"texts": ["a b", "c"]})).json()
    assert len(r["vectors"]) == 2 and r["usage"]["input"] == 3
    r = await api.post(
        "/v1/rerank", json={"query": "cold river", "texts": ["tax", "a cold river"]}
    )
    assert [x["index"] for x in r.json()] == [1, 0]
    assert "https://eu-discoveryengine.googleapis.com" in vendor.requests[-1][0]
    vendor.fail = {":rank": 403}
    r = await api.post("/v1/rerank", json={"query": "q", "texts": ["t"]})
    assert r.json() == {"code": "model_refused"}  # never the vendor's words
    r = await api.post("/v1/rerank", json={"query": "private words" * 999, "texts": []})
    assert (r.status_code, r.text) == (422, '{"code":"invalid"}')


async def test_openai_is_asked_only_what_each_of_its_models_takes(settings, vendor):
    async with httpx.AsyncClient(transport=httpx.MockTransport(vendor)) as http:
        models = Models(settings, http)
        for name in ("text-embedding-3-small", "bge-m3"):
            target = Target("openai", name, "https://api.openai.com/v1")
            await models.embed(target, ["a"], query=False)
        for name in ("gpt-6-mini", "qwen3"):
            target = Target("openai", name, "https://api.openai.com/v1")
            await models.extract(target, ["a"])
    new, other = vendor.sent("/embeddings")
    assert new["dimensions"] == EMBED_DIM and "dimensions" not in other
    reasoning, plain = vendor.sent("/chat/completions")
    assert "temperature" not in reasoning and plain["temperature"] == 0


async def test_only_the_apps_accounts_get_in(api, settings, monkeypatch):
    with pytest.raises(ValidationError):
        Settings(env="dev", database_url="x")  # deployed without an audience
    closed = settings.model_copy(
        update={"audience": "https://rag", "callers": "api@x.iam, worker@x.iam"}
    )
    api._transport.app.dependency_overrides[get_settings] = lambda: closed
    claims = {"exp": time.time() + 60, "email_verified": True}
    known = {
        "good": {**claims, "email": "api@x.iam"},
        "stranger": {**claims, "email": "me@x.fr"},
    }
    monkeypatch.setattr(auth, "_claims", lambda token, audience: known.get(token))
    url = f"/v1/orgs/{uuid4()}/graph"
    for token, status in (("", 403), ("bad", 403), ("stranger", 403), ("good", 200)):
        r = await api.get(url, headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == status, token
    assert (await api.get("/health")).status_code == 200

    # off Google Cloud: the shared token, and nothing else
    secret = "s" * 32
    with pytest.raises(ValidationError, match="32 characters"):
        Settings(env="dev", database_url="x", service_token="short")
    shared = Settings(env="dev", database_url="x", service_token=secret)
    closed = settings.model_copy(update={"service_token": shared.service_token})
    for token, status in (("", 403), ("good", 403), ("x" * 32, 403), (secret, 200)):
        r = await api.get(url, headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == status, token


def test_passages_and_names():
    pages = [(1, "a " * 450 + "\n\n" + "b " * 300), (2, "c " * 100)]
    pieces = chunk(pages)
    assert [p for p, _ in pieces] == [1, 1]
    assert pieces[0][1].split()[-1] == "a"  # cut at the paragraph
    assert pieces[1][1].split()[0] == "a"  # and overlapping
    assert chunk([(1, " \x00 ")]) == []
    assert norm("  Node.JS ") == "node js" and norm("C++") == "c++"
    assert contains(norm("Il travaille chez L'Oréal."), norm("L'ORÉAL"))
    assert not contains(norm("Pythonic code"), norm("Python"))
