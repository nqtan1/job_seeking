"""The Today brief (Daybook B14): every kind of line with the link that opens it, the tenant and
member boundaries of the reviews, and the query budget of the request."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.config import get_settings
from recruitai.core.db import bind_org
from recruitai.modules.agents.flows.runs import REVIEW_TTL
from recruitai.modules.calendar.models import CalendarBlock
from recruitai.modules.today import service as today
from recruitai.modules.work.models import SessionStep, WorkSession
from tests.integration.test_flow_review import node_of, parked, review_flow
from tests.integration.test_flows import (
    BASE,
    edge,
    input_node,
    make_flow,
    org_of,
    output_node,
    run_now,
)


@pytest.fixture(autouse=True)
def _on(app: FastAPI) -> None:
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"helpers_enabled": True, "results_enabled": True}
    )


async def _blocks(db: AsyncSession, org: UUID, user: UUID) -> UUID:
    """A block coming up and one already over; only the first is next."""
    soon = datetime.now(UTC) + timedelta(days=1)
    past = soon - timedelta(days=3)
    blocks = [
        CalendarBlock(org_id=org, user_id=user, title=t, starts_at=at,
                      ends_at=at + timedelta(hours=2))
        for t, at in (("Deep work", soon), ("Done already", past))
    ]  # fmt: skip
    db.add_all(blocks)
    await db.flush()
    return blocks[0].id


async def _session(db: AsyncSession, client, who, org: UUID, status: str) -> dict:
    """A work with one agent session in ``status``; a waiting one has its waiting step."""
    work = (
        await client.post(f"{BASE}/works", headers=who, json={"title": status})
    ).json()
    await bind_org(db, org)
    user = await db.scalar(
        text("SELECT user_id FROM memberships WHERE org_id = :o"), {"o": org}
    )
    session = WorkSession(
        org_id=org, work_id=UUID(work["id"]), user_id=user, status=status
    )
    db.add(session)
    await db.flush()
    ids = {"work_id": work["id"], "session_id": str(session.id)}
    if status == "waiting":
        step = SessionStep(
            org_id=org,
            session_id=session.id,
            n=1,
            state="waiting",
            tool_id="send_email",
        )
        db.add(step)
        await db.flush()
        ids["step_id"] = str(step.id)
    return ids


async def _day(client, db: AsyncSession, who) -> dict[str, Any]:
    """One of every kind: a work waiting for a review, a work running, a flow run waiting at a
    review step, a flow run running, a finished flow result, a calendar block."""
    org = await org_of(client, who)
    await bind_org(db, org)
    ada_user = await db.scalar(
        text("SELECT user_id FROM memberships WHERE org_id = :o"), {"o": org}
    )
    review = await review_flow(client, who)
    i, o = input_node("n"), output_node("r")
    plain = await make_flow(client, who, [i, o], [edge(i, o, {"r": "{{n}}"})])
    llm = FakeLLMGateway()
    done = await run_now(client, db, llm, who, plain, {"n": "hello"}, org)
    live = await run_now(client, db, llm, who, plain, {"n": "again"}, org)
    await db.execute(
        text("UPDATE flow_runs SET status = 'running' WHERE id = :i"), {"i": live["id"]}
    )
    return {
        "org": org,
        "waiting": await _session(db, client, who, org, "waiting"),
        "working": await _session(db, client, who, org, "running"),
        "review": await parked(client, db, who, review, org),
        "node": node_of(review),
        "running": live["id"],
        "review_flow": review["id"],
        "plain_flow": plain["id"],
        "result": done["id"],
        "block": str(await _blocks(db, org, ada_user)),
    }


def _lines(body: dict) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for part in ("needs_you", "running", "results", "calendar"):
        for item in body[part]:
            out.setdefault(item["kind"], []).append(item)
    return out


async def test_each_kind_of_line_comes_with_the_link_that_opens_it(
    client, db_session, task_app, ada
):
    day = await _day(client, db_session, ada)

    r = await client.get(f"{BASE}/today", headers=ada)

    assert r.status_code == 200, r.text
    lines = _lines(r.json())
    links = {k: [i["link"] for i in v] for k, v in lines.items()}
    assert links == {
        "session_review": [{"route": "work", "ids": day["waiting"]}],
        "flow_review": [
            {
                "route": "flow_run",
                "ids": {
                    "run_id": day["review"],
                    "flow_id": day["review_flow"],
                    "node_id": day["node"],
                },
            }
        ],
        "work_running": [{"route": "work", "ids": day["working"]}],
        "flow_running": [
            {
                "route": "flow_run",
                "ids": {"run_id": day["running"], "flow_id": day["plain_flow"]},
            }
        ],
        "result": [{"route": "result", "ids": {"result_id": day["result"]}}],
        "calendar_block": [{"route": "calendar", "ids": {"block_id": day["block"]}}],
    }
    review = lines["flow_review"][0]
    since = datetime.fromisoformat(review["at"])
    assert datetime.fromisoformat(review["expires_at"]) == since + REVIEW_TTL
    assert lines["session_review"][0]["detail"] == "send_email"
    assert "hello" in lines["result"][0]["detail"]
    # the review with an expiry comes before the one without
    assert [i["kind"] for i in r.json()["needs_you"]] == [
        "flow_review",
        "session_review",
    ]


async def test_reviews_of_another_org_never_appear_and_a_member_sees_only_shared_ones(
    client, db_session, task_app, ada, bob
):
    day = await _day(client, db_session, ada)

    other = (await client.get(f"{BASE}/today", headers=bob)).json()
    assert other["needs_you"] == other["running"] == other["results"] == []
    assert other["calendar"] == []

    # bob joins ada's org as a member: her flow's review is the org's, her session's is hers
    await db_session.execute(
        text(
            "INSERT INTO memberships (id, org_id, user_id, role) SELECT gen_random_uuid(),"
            " :o, id, 'member' FROM users WHERE email = 'bob@example.com'"
        ),
        {"o": day["org"]},
    )
    member = {**bob, "X-Org-Id": str(day["org"])}
    lines = _lines((await client.get(f"{BASE}/today", headers=member)).json())
    assert [i["kind"] for i in lines.get("flow_review", [])] == ["flow_review"]
    assert "session_review" not in lines and "calendar_block" not in lines
    assert len(lines["work_running"]) == 1  # running works are the org's


async def test_the_brief_stays_within_six_queries_and_calls_no_model(
    client, db_session, task_app, ada
):
    day = await _day(client, db_session, ada)
    user = await db_session.scalar(
        text("SELECT user_id FROM memberships WHERE org_id = :o"), {"o": day["org"]}
    )
    settings = get_settings().model_copy(
        update={"helpers_enabled": True, "results_enabled": True}
    )
    statements: list[str] = []
    engine = (await db_session.connection()).engine.sync_engine

    def listen(*a: Any) -> None:
        statements.append(a[2])

    event.listen(engine, "before_cursor_execute", listen)
    try:
        brief = await today.brief(
            db_session, settings, org_id=day["org"], user_id=user, role="owner"
        )
    finally:
        event.remove(engine, "before_cursor_execute", listen)

    # every source answered (so every query ran), within the budget, none of them an AI call
    assert brief.needs_you and brief.running and brief.results and brief.calendar
    assert 0 < len(statements) <= 6, statements
    assert not [s for s in statements if "ai_calls" in s]
