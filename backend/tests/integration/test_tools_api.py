"""/api/v1/tools (ADR 0039, 0043): the catalogue of the packs that are on, the tools service's
health, and "Try it" on the Tools page."""

from dataclasses import replace
from datetime import UTC, datetime

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.ai.prompts.jobs import PROMPT_VERSION
from recruitai.config import get_settings
from recruitai.core import tool_calls, tools
from recruitai.core.errors import AppError, NotFound, UpstreamUnavailable
from recruitai.modules.agents.connections.service import NotAvailable
from tests.unit.test_jobs_parser import blank_job


async def test_get_tools_lists_the_packs_that_are_on(
    client: httpx.AsyncClient, emulator_token, monkeypatch
):
    ada = {"Authorization": f"Bearer {emulator_token('uid-ada', 'ada@example.com')}"}
    r = await client.get("/api/v1/tools", headers=ada)
    assert r.status_code == 200
    by_id = {t["id"]: t for t in r.json()}
    # chat only: no flow step
    assert set(by_id) == {i for i, t in tools.all().items() if not t.chat_only}
    assert by_id["web_search"]["level"] == 1  # reads untrusted text: research level
    assert (
        by_id["send_email"]
        == {
            "id": "send_email",
            "pack": "messages",
            "inputs": [
                {"name": "to", "required": True},
                {"name": "subject", "required": True},
                {"name": "body", "required": True},
            ],
            "outputs": ["status"],
            "effect": "outside",
            "ai_uses": 0,
            "daily_cap": 20,
            "needs_job": False,
            "chat": False,
            "page": None,
            "mcp": False,
            "level": 3,  # acts outside the app
            "grantable": True,  # its target ("to") is one of its inputs: a permission can match it
            # what a flow step can have typed on it: one text field per input
            "settings": [
                {
                    "key": k,
                    "kind": "text",
                    "label_key": f"helpers.fixed.{k}",
                    "required": False,
                    "choices": [],
                    "min": None,
                    "max": None,
                }
                for k in ("to", "subject", "body")
            ],
        }
    )

    # a pack behind a Settings flag (here the web pack, behind radar_enabled) disappears when it is off
    web = {
        k: replace(t, flag="radar_enabled")
        for k, t in tools.all().items()
        if t.pack == "web"
    }
    monkeypatch.setattr(tools, "_TOOLS", {**tools.all(), **web})
    off = get_settings().model_copy(update={"radar_enabled": False})
    client._transport.app.dependency_overrides[get_settings] = lambda: off  # type: ignore[attr-defined]
    r = await client.get("/api/v1/tools", headers=ada)
    assert {t["pack"] for t in r.json()} == {
        "calendar",
        "career",
        "core",
        "messages",
        "shopping",
    }
    client._transport.app.dependency_overrides.pop(get_settings)  # type: ignore[attr-defined]


async def test_try_runs_an_agent_tool_for_real_for_its_account_only(
    client: httpx.AsyncClient, fake_llm: FakeLLMGateway, ada, bob
):
    url = "/api/v1/tools/{}/try"
    note = {"inputs": {"title": "Lyon offers", "body": "Three to read."}}
    r = await client.post(url.format("save_note"), headers=ada, json=note)
    assert r.status_code == 200
    assert (
        r.json()["remote"] is False
    )  # no TOOLS_URL here: the same handler, in-process
    note_id = r.json()["outputs"]["note_id"]
    assert (
        await client.get(f"/api/v1/notes/{note_id}", headers=ada)
    ).status_code == 200
    assert (
        await client.get(f"/api/v1/notes/{note_id}", headers=bob)
    ).status_code == 404

    fake_llm.queue(PROMPT_VERSION, blank_job())
    job = (await client.post("/api/v1/jobs", headers=bob, json={"source": "manual", "text": "Dev"})).json()  # fmt: skip
    lookup = url.format("job_lookup")
    r = await client.post(lookup, headers=ada, json={"job_id": job["id"]})
    assert r.status_code == 404  # another account's job is never read
    r = await client.post(lookup, headers=bob, json={"job_id": job["id"]})
    assert set(r.json()["outputs"]) == set(tools.get("job_lookup").outputs)

    # only what an agent can use; inputs are the tool's own; a job tool needs a job
    for tool in ("send_email", "remember", "nope"):
        assert (
            await client.post(url.format(tool), headers=ada, json={})
        ).status_code == 404
    bad = [
        ("save_note", {"inputs": {"title": "T"}}),
        ("save_note", {"inputs": {"title": "T", "body": "B", "secret": "x"}}),
        ("job_lookup", {}),
    ]
    for tool, body in bad:
        assert (
            await client.post(url.format(tool), headers=ada, json=body)
        ).status_code == 422
    assert (await client.post(url.format("save_note"), json=note)).status_code == 401


async def test_status_shows_each_tool_working_failing_or_untried(
    client: httpx.AsyncClient, ada, db_engine: AsyncEngine, monkeypatch
):
    clear = text("DELETE FROM rate_hits WHERE key LIKE 'tool:%'")
    async with (
        db_engine.begin() as conn
    ):  # outcomes commit for real (their own transaction)
        await conn.execute(clear)
    plain = get_settings().model_copy(update={"france_travail_client_id": None})
    monkeypatch.setattr(tool_calls, "get_settings", lambda: plain)

    async def health(full: bool = False) -> dict[str, dict[str, str | None]]:
        r = await client.get("/api/v1/tools/status", headers=ada)
        assert r.json()["remote"] is False  # no TOOLS_URL here: in-process, always up
        got = r.json()["tools"]
        return got if full else {k: {"state": v["state"], "reason": v["reason"]} for k, v in got.items()}  # fmt: skip

    before = await health(full=True)
    assert before["save_note"] == {"state": "untried", "reason": None, "last_ok": None, "last_fail": None}  # fmt: skip
    assert before["job_search"]["reason"] == "not_configured"

    url = "/api/v1/tools/save_note/try"
    note = {"inputs": {"title": "Secret title", "body": "Secret body."}}
    assert (await client.post(url, headers=ada, json=note)).status_code == 200
    after = (await health(full=True))["save_note"]
    assert (after["state"], after["last_fail"]) == ("working", None)
    ago = datetime.now(UTC) - datetime.fromisoformat(str(after["last_ok"]))
    assert 0 <= ago.total_seconds() < 3600  # the start of this call's hourly window

    async def refused(c: tools.Call) -> dict[str, str]:
        raise NotFound()  # the user's input: not a broken tool

    monkeypatch.setitem(tools._HANDLERS, "save_note", refused)
    for _ in range(3):
        assert (await client.post(url, headers=ada, json=note)).status_code == 404
    assert (await health())["save_note"]["state"] == "working"

    # an outage counts whatever its code (France Travail down, a connector, the AI gateway)
    outages = [tools.ToolFailed(), UpstreamUnavailable(code="job_provider_unavailable")]
    outages += [NotAvailable(), UpstreamUnavailable(code="ai_timeout"), AppError()]
    for exc in outages:

        async def broken(c: tools.Call, exc: AppError = exc) -> dict[str, str]:
            raise exc

        monkeypatch.setitem(tools._HANDLERS, "save_note", broken)
        r = await client.post(url, headers=ada, json=note)
        assert r.status_code == exc.status_code >= 500
    assert (await health())["save_note"] == {
        "state": "unavailable",
        "reason": "failing",
    }

    async with db_engine.begin() as conn:  # keys only: never the arguments or answers
        keys = (await conn.execute(text("SELECT key, count FROM rate_hits WHERE key LIKE 'tool:%'"))).all()  # fmt: skip
        await conn.execute(clear)
    assert sorted(keys) == [("tool:save_note:fail", 5), ("tool:save_note:ok", 4)]
