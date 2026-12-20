"""Live run events (ADR 0057): the SSE route, resume, tenancy, the NOTIFY payload and RLS."""

import asyncio
import json
from uuid import UUID, uuid4

import psycopg
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.config import get_settings
from recruitai.core import run_events
from recruitai.core.db import bind_org, database_url
from recruitai.modules.agents.flows import engine
from tests.integration.test_flows import (
    BASE,
    edge,
    input_node,
    make_flow,
    org_of,
    output_node,
    run_now,
)


def frames(body: str) -> list[dict]:
    """The ``data:`` JSON of every event in a stream body; heartbeat comments are skipped."""
    return [
        json.loads(line.removeprefix("data: "))
        for line in body.splitlines()
        if line.startswith("data: ")
    ]


async def test_stream_in_order_resume_and_other_org(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org = await org_of(client, ada)
    i, t, o = (
        input_node("n"),
        {"type": "transform", "id": str(uuid4()), "op": "trim"},
        output_node("r"),
    )
    flow = await make_flow(
        client, ada, [i, t, o],
        [edge(i, t, {"text": "{{n}}"}), edge(t, o, {"r": "{{text}}"})],
    )  # fmt: skip
    run = await run_now(client, db_session, fake_llm, ada, flow, {"n": "hi"}, org)
    url = f"{BASE}/runs/flow/{run['id']}/events"

    r = await client.get(url, headers=ada)
    assert r.status_code == 200 and r.headers["content-type"].startswith(
        "text/event-stream"
    )
    events = frames(r.text)
    seqs = [e["seq"] for e in events]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)
    started = [e["step"]["title"] for e in events if e["step"]["state"] == "running"]
    assert started == ["input", "transform", "output"]  # the three steps, in order
    assert events[-1]["type"] == "done" and events[-1]["step"]["reason"] == "ok"

    again = await client.get(url, headers=ada | {"Last-Event-ID": str(seqs[2])})
    assert [e["seq"] for e in frames(again.text)] == seqs[
        3:
    ]  # resumes after that event

    # tenancy: another org reads nothing and cannot tell the run exists; a flow id is no session
    assert (await client.get(url, headers=bob)).status_code == 404
    session_url = f"{BASE}/runs/session/{run['id']}/events"
    assert (await client.get(session_url, headers=ada)).status_code == 404
    assert (
        await client.get(f"{BASE}/runs/flow/{uuid4()}/events", headers=ada)
    ).status_code == 404
    assert (await client.get(url)).status_code == 401


async def test_notify_carries_only_the_event_id(db_engine, db_session):
    org = uuid4()
    async with db_engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
    conninfo = (
        database_url(get_settings())
        .set(drivername="postgresql")
        .render_as_string(hide_password=False)
    )
    try:
        async with await psycopg.AsyncConnection.connect(
            conninfo, autocommit=True
        ) as listener:
            await listener.execute(f"LISTEN {run_events.CHANNEL}")
            async with db_engine.connect() as conn:
                session = AsyncSession(bind=conn)
                seq = await run_events.emit(
                    session, org_id=org, run_id=uuid4(), event_type="step",
                    step={"id": "x", "title": "SECRET-TITLE", "state": "ok"},
                )  # fmt: skip
                await session.commit()
            note = await anext(listener.notifies(timeout=5))
        assert note.payload == str(seq) and note.payload.isdigit()
    finally:
        async with db_engine.begin() as conn:
            await conn.execute(
                text("DELETE FROM organizations WHERE id = :i"), {"i": org}
            )


async def test_run_events_under_row_level_security(db_session: AsyncSession):
    """As a role the policy applies to: an org reads and writes only its own events."""
    a, b = uuid4(), uuid4()
    for org in (a, b):
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
    await db_session.execute(text("CREATE ROLE rls_events_test NOSUPERUSER"))
    await db_session.execute(text("GRANT USAGE ON SCHEMA public TO rls_events_test"))
    await db_session.execute(
        text("GRANT SELECT, INSERT, DELETE ON run_events TO rls_events_test")
    )
    await db_session.execute(
        text("GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO rls_events_test")
    )
    await db_session.execute(text("SET LOCAL ROLE rls_events_test"))
    run = uuid4()
    step = {"id": "s", "title": "t", "state": "ok"}
    for org in (a, b):
        await run_events.emit(
            db_session, org_id=org, run_id=run, event_type="step", step=step
        )
    await bind_org(db_session, a)
    mine = await run_events.after(db_session, org_id=a, kind="flow", run_id=run, seq=0)
    assert len(mine) == 1
    theirs = await db_session.execute(
        text("SELECT 1 FROM run_events WHERE org_id = :o"), {"o": b}
    )
    assert (
        theirs.first() is None
    )  # asking for B's rows while bound to A: nothing, not an error
    assert (
        await db_session.execute(text("SELECT count(*) FROM run_events"))
    ).scalar_one() == 1


async def test_the_shared_listener_wakes_a_stream_on_commit(db_engine):
    org = uuid4()
    async with db_engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
    try:
        async with run_events.watch() as wake:
            wake.clear()  # the first connect wakes streams once
            async with db_engine.connect() as conn:
                session = AsyncSession(bind=conn)
                await run_events.emit(
                    session, org_id=org, run_id=uuid4(), event_type="done", step={}
                )
                await session.commit()
            await asyncio.wait_for(wake.wait(), 5)
        assert run_events._hub is None  # the last stream closed the listener
    finally:
        async with db_engine.begin() as conn:
            await conn.execute(
                text("DELETE FROM organizations WHERE id = :i"), {"i": org}
            )


async def test_the_listener_comes_back_after_its_connection_dies(db_engine):
    org = uuid4()
    async with db_engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
    try:
        async with run_events.watch() as wake:
            async with db_engine.begin() as conn:
                await conn.execute(
                    text(
                        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                        "WHERE query = :q AND pid <> pg_backend_pid()"
                    ),
                    {"q": f"LISTEN {run_events.CHANNEL}"},
                )
            await asyncio.wait_for(
                wake.wait(), 10
            )  # it listens again and wakes the streams
            wake.clear()
            async with db_engine.connect() as conn:
                session = AsyncSession(bind=conn)
                await run_events.emit(
                    session, org_id=org, run_id=uuid4(), event_type="done", step={}
                )
                await session.commit()
            await asyncio.wait_for(wake.wait(), 5)
    finally:
        async with db_engine.begin() as conn:
            await conn.execute(
                text("DELETE FROM organizations WHERE id = :i"), {"i": org}
            )


async def test_stream_limits_per_user_and_per_org(
    client, db_session, fake_llm, task_app, ada
):
    from recruitai.modules.agents.flows import events_router

    org = await org_of(client, ada)
    missing = f"{BASE}/runs/flow/{uuid4()}/events"
    # the org already has ten streams open in this process: the next is refused
    events_router._open[org] = events_router.MAX_STREAMS_PER_ORG
    try:
        # an unknown run is 404 before the cap; so seed a real run first
        i, o = input_node("n"), output_node("r")
        f = await make_flow(client, ada, [i, o], [edge(i, o, {"r": "{{n}}"})])
        r = await client.post(
            f"{BASE}/flows/{f['id']}/runs", headers=ada, json={"inputs": {"n": "x"}}
        )
        await engine.execute(
            db_session, fake_llm, org_id=org, run_id=UUID(r.json()["id"])
        )  # finished: its stream ends at once
        url = f"{BASE}/runs/flow/{r.json()['id']}/events"
        refused = await client.get(url, headers=ada)
        assert (
            refused.status_code == 429 and refused.json()["code"] == "too_many_streams"
        )
    finally:
        events_router._open.pop(org, None)
    ok = await client.get(
        url, headers=ada
    )  # a slot is free again; the stream ends, slot returns
    assert ok.status_code == 200 and events_router._open[org] == 0
    codes = [(await client.get(missing, headers=ada)).status_code for _ in range(32)]
    assert 429 in codes and codes[0] == 404  # 30 a minute per person


async def test_a_client_gone_before_the_first_frame_still_frees_its_slot(
    client, db_session, fake_llm, task_app, ada
):
    from recruitai.core.tenancy import OrgContext
    from recruitai.modules.agents.flows import events_router

    org = await org_of(client, ada)
    i, o = input_node("n"), output_node("r")
    f = await make_flow(client, ada, [i, o], [edge(i, o, {"r": "{{n}}"})])
    r = await client.post(
        f"{BASE}/flows/{f['id']}/runs", headers=ada, json={"inputs": {"n": "x"}}
    )
    ctx = OrgContext(org, uuid4(), "owner")
    response = await events_router.run_event_stream(
        "flow", UUID(r.json()["id"]), ctx, db_session, 0
    )
    assert events_router._open[org] == 1  # counted at once, before any frame

    async def gone():
        return {"type": "http.disconnect"}

    async def nothing(_message):
        return None

    await response({"type": "http"}, gone, nothing)
    assert events_router._open[org] == 0


async def test_a_missing_run_never_fails_the_step_write(db_session: AsyncSession):
    from recruitai.modules.agents.flows.repository import steps

    org = uuid4()
    await db_session.execute(
        text("INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"),
        {"i": org},
    )
    run = uuid4()
    await steps._announce(
        db_session, org_id=org, run_id=run, step_id=uuid4(), node_id=uuid4(),
        status="running", reason=None, label=("agent", None),
    )  # fmt: skip
    (event,) = await run_events.after(
        db_session, org_id=org, kind="flow", run_id=run, seq=0
    )
    assert event["step"]["title"] == "agent" and event["step"]["state"] == "running"
