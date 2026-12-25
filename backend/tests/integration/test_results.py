"""Results library (ADR 0046): folders, one folder paged, the merged view, tenancy and the flag."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.config import get_settings
from recruitai.core.tools import Call, read
from recruitai.modules.letters.models import Letter
from recruitai.modules.notes.models import Note
from tests.integration.test_flows import (
    edge,
    input_node,
    make_flow,
    org_of,
    output_node,
    run_now,
)

BASE = "/api/v1/results"


@pytest.fixture(autouse=True)
def _on(app: FastAPI) -> None:
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"results_enabled": True}
    )


async def _letter(db: AsyncSession, org) -> None:
    db.add(
        Letter(
            org_id=org,
            content={
                "subject": "Data engineer at Acme",
                "recipient": {"company": "Acme"},
            },
            language="en",
            tone="professional",
            length="standard",
            company_type="corporate",
            schema_version=1,
        )
    )
    await db.flush()


async def test_folders_items_and_the_merged_view(
    client: httpx.AsyncClient, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org = await org_of(client, ada)
    note = {"title": "Acme notes", "body": "Acme hires in Lyon."}
    assert (
        await client.post("/api/v1/notes", headers=ada, json=note)
    ).status_code == 201
    await _letter(db_session, org)
    i, o = input_node("n"), output_node("report")
    flow = await make_flow(client, ada, [i, o], [edge(i, o, {"report": "{{n}}"})])
    run = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "**hello**, you"}, org
    )
    assert run["status"] == "done", run

    folders = {
        f["kind"]: f for f in (await client.get(f"{BASE}/folders", headers=ada)).json()
    }
    assert {k: f["count"] for k, f in folders.items()} == {
        "flow_runs": 1,
        "notes": 1,
        "letters": 1,
        "cv_reviews": 0,
        "fit": 0,
    }
    assert folders["flow_runs"]["flows"] == [
        {"flow_id": flow["id"], "name": "F", "count": 1}
    ]

    every = (await client.get(BASE, headers=ada)).json()
    assert sorted(r["kind"] for r in every) == ["flow_runs", "letters", "notes"]
    by_kind = {r["kind"]: r for r in every}
    assert by_kind["flow_runs"]["link"] == f"/automations/runs/{run['id']}"
    assert by_kind["flow_runs"]["subtitle"] == "hello, you"  # its words, not JSON
    assert by_kind["letters"]["title"] == "Data engineer at Acme"
    assert (
        by_kind["notes"]["subtitle"] == "Acme hires in Lyon."
        and by_kind["notes"]["link"] is None
    )
    one = await client.get(
        BASE, headers=ada, params={"folder": "flow_runs", "flow_id": flow["id"]}
    )
    assert [r["id"] for r in one.json()] == [run["id"]]

    # another org sees nothing, even asking for this flow by id
    assert all(
        f["count"] == 0
        for f in (await client.get(f"{BASE}/folders", headers=bob)).json()
    )
    assert (await client.get(BASE, headers=bob)).json() == []
    other = await client.get(
        BASE, headers=bob, params={"folder": "flow_runs", "flow_id": flow["id"]}
    )
    assert other.json() == []


async def test_one_folder_pages_by_before(
    client: httpx.AsyncClient, db_session: AsyncSession, ada
):
    org = await org_of(client, ada)
    day = datetime(2026, 12, 1, tzinfo=UTC)  # one test transaction: now() would tie
    for n in range(3):
        db_session.add(
            Note(org_id=org, title=f"n{n}", body="b", created_at=day + timedelta(n))
        )
    await db_session.flush()
    first = (
        await client.get(BASE, headers=ada, params={"folder": "notes", "limit": 2})
    ).json()
    assert [r["title"] for r in first] == ["n2", "n1"]
    rest = await client.get(
        BASE,
        headers=ada,
        params={"folder": "notes", "limit": 2, "before": first[-1]["created_at"]},
    )
    assert [r["title"] for r in rest.json()] == ["n0"]
    too_big = await client.get(
        BASE, headers=ada, params={"folder": "notes", "limit": 51}
    )
    assert too_big.status_code == 422


async def test_search_matches_titles_and_pages(
    client: httpx.AsyncClient, db_session: AsyncSession, ada, bob
):
    org = await org_of(client, ada)
    day = datetime(2026, 12, 1, tzinfo=UTC)
    for n in range(60):  # more than one scan batch: the matches sit on both sides of it
        title = f"Acme {n}" if n % 20 == 0 else f"other {n}"
        db_session.add(
            Note(org_id=org, title=title, body="b", created_at=day + timedelta(n))
        )
    await db_session.flush()
    q = {"folder": "notes", "q": " aCMe ", "limit": 2}
    first = (await client.get(BASE, headers=ada, params=q)).json()
    assert [r["title"] for r in first] == ["Acme 40", "Acme 20"]
    rest = await client.get(
        BASE, headers=ada, params={**q, "before": first[-1]["created_at"]}
    )
    assert [r["title"] for r in rest.json()] == ["Acme 0"]
    every = (await client.get(BASE, headers=ada, params={"q": "acme 2"})).json()
    assert [r["title"] for r in every] == ["Acme 20"]
    assert (await client.get(BASE, headers=bob, params={"q": "acme"})).json() == []
    long = await client.get(BASE, headers=ada, params={"q": "x" * 101})
    assert long.status_code == 422


async def test_off_is_404_and_me_says_so(client: httpx.AsyncClient, app: FastAPI, ada):
    assert (await client.get("/api/v1/me", headers=ada)).json()[
        "results_enabled"
    ] is True
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"results_enabled": False}
    )
    assert (await client.get(BASE, headers=ada)).status_code == 404
    assert (await client.get(f"{BASE}/folders", headers=ada)).status_code == 404
    assert (await client.get("/api/v1/me", headers=ada)).json()[
        "results_enabled"
    ] is False


async def test_feedback_rates_a_run_and_becomes_the_flows_lessons(
    client: httpx.AsyncClient, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org = await org_of(client, ada)

    async def _flow():
        i, o = input_node("n"), output_node("r")
        return await make_flow(client, ada, [i, o], [edge(i, o, {"r": "{{n}}"})])

    async def _run(flow):
        return await run_now(
            client, db_session, fake_llm, ada, flow, {"n": "hello"}, org
        )

    async def _rate(run, rating, note, headers=ada):
        return await client.put(
            f"{BASE}/{run['id']}/feedback",
            headers=headers,
            json={"rating": rating, "note": note},
        )

    async def _lessons(flow_id, org_id=org):
        call = Call(db_session, fake_llm, org_id, None, None, {"flow_id": flow_id})
        return await read("lessons", call)

    async def _listed(run):
        items = (await client.get(BASE, headers=ada)).json()
        item = next(r for r in items if r["id"] == run["id"])
        return item["rating"], item["feedback"]

    flow, other = await _flow(), await _flow()
    runs = [await _run(flow) for _ in range(7)]
    elsewhere = await _run(other)
    assert await _listed(runs[0]) == (None, None)
    assert await _lessons(flow["id"]) is None

    for n, run in enumerate(runs[:6]):
        assert (await _rate(run, 1, f"note {n}")).status_code == 204
    seen = (await client.get(f"/api/v1/flow-runs/{runs[0]['id']}", headers=ada)).json()
    assert (seen["rating"], seen["feedback"]) == (1, "note 0")
    assert (await _rate(runs[6], -1, None)).status_code == 204  # no note: no lesson
    assert (await _rate(elsewhere, 1, "other flow")).status_code == 204
    got = await _lessons(flow["id"])
    assert got == {
        "lessons": [{"rating": 1, "note": f"note {n}"} for n in (5, 4, 3, 2, 1)]
    }
    assert await _lessons(flow["id"], uuid4()) is None  # another org, same flow id

    # change (cleaned, one line, clipped), then clear
    assert (
        await _rate(runs[0], -1, " too\u200b long\n" + "x" * 300)
    ).status_code == 204
    rating, stored = await _listed(runs[0])
    assert rating == -1 and stored.startswith("too long\nx") and len(stored) == 309
    latest = (await _lessons(flow["id"]))["lessons"][0]
    assert latest["note"].startswith("too long x") and len(latest["note"]) == 200
    assert (await _rate(runs[0], None, None)).status_code == 204
    assert await _listed(runs[0]) == (None, None)

    for bad in ({"rating": 2, "note": None}, {"rating": 1, "note": "x" * 501}, {}):
        res = await client.put(
            f"{BASE}/{runs[0]['id']}/feedback", headers=ada, json=bad
        )
        assert res.status_code == 422, bad
    assert (await _rate(runs[1], -1, "mine now", headers=bob)).status_code == 404
    assert await _listed(runs[1]) == (1, "note 1")


async def test_a_deleted_result_is_gone_with_its_runs_but_still_counts_in_the_caps(
    client: httpx.AsyncClient, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org = await org_of(client, ada)
    i, o = input_node("n"), output_node("r")
    flow = await make_flow(client, ada, [i, o], [edge(i, o, {"r": "{{n}}"})])
    run, child, other = [
        await run_now(client, db_session, fake_llm, ada, flow, {"n": n}, org)
        for n in ("parent", "child", "other")
    ]
    ids = {"run": run["id"], "child": child["id"]}
    await db_session.execute(
        text("UPDATE flow_runs SET parent_run_id = :run WHERE id = :child"), ids
    )
    await db_session.execute(
        text(
            "INSERT INTO flow_effects (id, org_id, user_id, run_id, node_id, kind)"
            " SELECT gen_random_uuid(), org_id, user_id, id, gen_random_uuid(), 'send_email'"
            " FROM flow_runs WHERE id = :run"
        ),
        ids,
    )

    async def set_status(run_id: str, status: str) -> None:
        await db_session.execute(
            text("UPDATE flow_runs SET status = :s WHERE id = :r"),
            {"s": status, "r": run_id},
        )
        await db_session.commit()

    async def delete(who, run_id: str) -> httpx.Response:
        return await client.delete(f"/api/v1/flow-runs/{run_id}", headers=who)

    async def count(sql: str) -> int:
        return (await db_session.execute(text(sql), ids)).scalar_one()

    events = "SELECT count(*) FROM run_events WHERE run_id IN (:run, :child)"
    assert (await delete(bob, run["id"])).status_code == 404
    # refused while a run it started, or the run that started it, is live
    for live, target in ((child, run), (run, child), (run, run)):
        await set_status(live["id"], "running")
        refused = await delete(ada, target["id"])
        assert refused.status_code == 409 and refused.json()["code"] == "run_live"
        await set_status(live["id"], "done")
    assert await count(events) > 0

    assert (await delete(ada, run["id"])).status_code == 204
    left = (await client.get(BASE, headers=ada)).json()
    assert [r["id"] for r in left] == [other["id"]]
    assert (await delete(ada, child["id"])).status_code == 404
    assert await count(events) == 0
    assert await count("SELECT count(*) FROM flow_effects WHERE run_id IS NULL") == 1
