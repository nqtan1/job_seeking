"""The review step (ADR 0052): a run waits for a person, who approves, edits or rejects."""

import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.ai.prompts.coach import PROMPT_VERSION as COACH_PROMPT
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.telegram import FakeTelegram
from recruitai.modules.agents.connections.models import Connection
from recruitai.modules.agents.flows import engine
from recruitai.modules.agents.flows import repository as flow_repo
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.coach import inbox as coach_inbox
from recruitai.modules.coach import service as coach
from recruitai.modules.privacy import service as privacy
from tests.integration.test_coach_service import _inbox_items
from tests.integration.test_flows import (
    BASE,
    edge,
    end_event,
    input_node,
    make_flow,
    org_of,
    output_node,
    tool_node,
)

SECRET = "the private draft"


async def review_flow(client, who) -> dict:
    """Input -> Review -> Transform -> Output: one step depends on the decision."""
    i, check, o = input_node("n"), tool_node("review"), output_node("r", "d")
    t = {"type": "transform", "id": str(uuid4()), "op": "trim"}
    return await make_flow(
        client, who, [i, check, t, o],
        [
            edge(i, check, {"value": "{{n}}", "instructions": "check the facts"}),
            edge(check, t, {"text": "{{value}}"}),
            edge(t, o, {"r": "{{text}}"}),
            edge(check, o, {"d": "{{decision}}"}),
        ],
    )  # fmt: skip


async def parked(client, db, who, flow, org: UUID) -> str:
    r = await client.post(
        f"{BASE}/flows/{flow['id']}/runs", headers=who, json={"inputs": {"n": SECRET}}
    )
    assert r.status_code == 202, r.text
    await engine.execute(db, FakeLLMGateway(), org_id=org, run_id=UUID(r.json()["id"]))
    return r.json()["id"]


def node_of(flow: dict) -> str:
    return next(n["id"] for n in flow["graph"]["nodes"] if n["type"] == "tool")


async def decide(client, who, run_id: str, flow: dict, **body):
    return await client.post(
        f"{BASE}/flow-runs/{run_id}/review",
        headers=who,
        json={"node_id": node_of(flow)} | body,
    )


async def finish(client, db, who, run_id: str, org: UUID) -> dict:
    await engine.execute(db, FakeLLMGateway(), org_id=org, run_id=UUID(run_id))
    return (await client.get(f"{BASE}/flow-runs/{run_id}", headers=who)).json()


def review_step(run: dict) -> dict:
    return next(
        s for s in run["steps"] if (s["output"] or {}).keys() & {"kind", "decision"}
    )


async def test_approve_runs_the_rest_with_the_value_and_edit_passes_the_new_text(
    client, db_session, task_app, ada
):
    org = await org_of(client, ada)
    flow = await review_flow(client, ada)
    run_id = await parked(client, db_session, ada, flow, org)

    waiting = (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()
    assert waiting["status"] == "waiting" and waiting["wake_at"] is None
    assert review_step(waiting)["output"] == {
        "value": SECRET,
        "instructions": "check the facts",
        "kind": "review",
    }
    [row] = (await client.get(f"{BASE}/flow-runs", headers=ada)).json()
    assert row["awaiting_review"] is True

    # an untouched text sent back by the form is an approval, not an edit
    queued = await decide(client, ada, run_id, flow, decision="approve", value=SECRET)
    assert queued.status_code == 200 and queued.json()["status"] == "queued"
    done = await finish(client, db_session, ada, run_id, org)
    assert done["result"] == {"r": SECRET, "d": "approved"}
    [row] = (await client.get(f"{BASE}/flow-runs", headers=ada)).json()
    assert row["awaiting_review"] is False

    second = await parked(client, db_session, ada, flow, org)
    edited = await decide(
        client,
        ada,
        second,
        flow,
        decision="approve",
        value="better\u200b text",
        note="ok",
    )
    assert review_step(edited.json())["output"] == {
        "value": "better text",
        "decision": "edited",
        "note": "ok",
    }
    done = await finish(client, db_session, ada, second, org)
    assert done["result"] == {"r": "better text", "d": "edited"}


async def test_reject_skips_the_rest_and_a_note_teaches_the_next_run(
    client, app, db_session, task_app, ada
):
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"results_enabled": True}
    )
    org = await org_of(client, ada)
    flow = await review_flow(client, ada)
    call = registry.Call(db_session, None, org, None, None, {"flow_id": flow["id"]})
    silent = await parked(client, db_session, ada, flow, org)
    assert (await decide(client, ada, silent, flow, decision="reject")).is_success
    assert await registry.read("lessons", call) is None  # no note, nothing recorded

    run_id = await parked(client, db_session, ada, flow, org)
    r = await decide(client, ada, run_id, flow, decision="reject", note="wrong source")
    run = r.json()
    assert r.status_code == 200 and run["status"] == "done" and run["finished_at"]
    assert run["result"] == {"decision": "rejected", "note": "wrong source"}
    assert [s["status"] for s in run["steps"]] == ["done", "done", "skipped", "skipped"]
    assert await registry.read("lessons", call) == {
        "lessons": [{"rating": -1, "note": "wrong source"}]
    }
    # still listed (so it can be rated again), with words instead of the decision's JSON
    listed = (await client.get(f"{BASE}/results?folder=flow_runs", headers=ada)).json()
    assert [(x["id"], x["subtitle"], x["rating"]) for x in listed] == [
        (run_id, "wrong source", -1),
        (silent, "", None),
    ]


async def test_a_stale_page_cannot_decide_a_review_it_has_not_shown(
    client, db_session, task_app, ada
):
    org = await org_of(client, ada)
    i, one, two, o = (
        input_node("n"),
        tool_node("review"),
        tool_node("review"),
        output_node("r"),
    )
    flow = await make_flow(
        client, ada, [i, one, two, o],
        [
            edge(i, one, {"value": "{{n}}"}),
            edge(one, two, {"value": "{{value}}"}),
            edge(two, o, {"r": "{{value}}"}),
        ],
    )  # fmt: skip
    run_id = await parked(client, db_session, ada, flow, org)
    first = {"node_id": one["id"], "decision": "approve"}
    assert (await decide(client, ada, run_id, flow, **first)).is_success
    run = await finish(client, db_session, ada, run_id, org)
    assert run["status"] == "waiting"  # now at the second review

    assert (await decide(client, ada, run_id, flow, **first)).status_code == 409
    second = first | {"node_id": two["id"]}
    assert (await decide(client, ada, run_id, flow, **second)).is_success


async def test_two_clicks_decide_once_and_a_stranger_gets_404(
    real_client, db_engine, task_app, users
):
    ada, bob = users["ada"], users["bob"]  # committed data: one session per request
    org = await org_of(real_client, ada)
    async with AsyncSession(db_engine, expire_on_commit=False) as db:
        flow = await review_flow(real_client, ada)
        run_id = await parked(real_client, db, ada, flow, org)

    stranger = await decide(real_client, bob, run_id, flow, decision="approve")
    assert stranger.status_code == 404
    both = await asyncio.gather(
        decide(real_client, ada, run_id, flow, decision="approve"),
        decide(real_client, ada, run_id, flow, decision="reject"),
    )
    assert sorted(r.status_code for r in both) == [200, 409]
    again = await decide(real_client, ada, run_id, flow, decision="approve")
    assert again.status_code == 409


async def test_a_run_asleep_on_a_wait_step_is_not_a_review(
    client, db_session, task_app, ada
):
    org = await org_of(client, ada)
    # a run asleep on a wait step is not a review
    i, nap, o = input_node("n"), tool_node("wait") | {"minutes": 5}, output_node("r")
    flow = await make_flow(
        client, ada, [i, nap, o],
        [edge(i, nap, {"value": "{{n}}"}), edge(nap, o, {"r": "{{value}}"})],
    )  # fmt: skip
    asleep = await parked(client, db_session, ada, flow, org)
    assert (
        await decide(client, ada, asleep, flow, decision="approve")
    ).status_code == 409


async def test_a_user_without_a_cv_gets_the_notice_and_never_the_reviewed_text(
    client, app, db_session, fake_llm, fake_storage, task_app, ada, bob
):
    me = (await client.get(f"{BASE}/me", headers=ada)).json()
    org = UUID(me["active_org_id"])
    user = UUID(me["user"]["id"])
    db_session.add(
        Connection(
            org_id=org,
            user_id=user,
            provider="telegram",
            status="active",
            chat_id=4242,
        )
    )
    await db_session.commit()
    flow = await review_flow(client, ada)
    run_id = await parked(client, db_session, ada, flow, org)

    link = f"/automations/runs/{run_id}"
    assert await _inbox_items(db_session, org) == [
        ("F: waiting for your review.", {"kind": "review_needed", "link": link})
    ]
    job = (
        await db_session.execute(
            text(
                "SELECT args FROM procrastinate_jobs"
                " WHERE task_name = 'coach:telegram_line' AND args->>'org_id' = :o"
            ),
            {"o": str(org)},
        )
    ).scalar_one()
    bot = FakeTelegram()
    await coach_inbox.mirror(
        db_session,
        bot,
        "https://app.test",
        org_id=org,
        user_id=user,
        message_id=UUID(job["message_id"]),
    )
    assert bot.sent == [(4242, f"F: waiting for your review.\nhttps://app.test{link}")]

    # the inbox of a user with no CV: theirs alone, readable, and and they can chat in it
    mine = (await client.get(f"{BASE}/coach/assistant", headers=ada)).json()
    theirs = (await client.get(f"{BASE}/coach/assistant", headers=bob)).json()
    assert mine["candidate_id"] is None and mine["id"] != theirs["id"]
    messages = f"{BASE}/coach/conversations/{mine['id']}/messages"
    assert (await client.get(messages, headers=bob)).status_code == 404
    fake_llm.queue_stream(COACH_PROMPT, ["hello"])
    chat = await client.post(messages, headers=ada, json={"content": "hi"})
    assert chat.status_code == 200 and "event: done" in chat.text, chat.text

    # exported with the account, and gone with it
    exported = await coach.export_data(db_session, org_id=org)
    assert [c["id"] for c in exported["coach_conversations"]] == [mine["id"]]

    async def no_identity() -> None:
        return None

    await privacy.delete_account(
        db_session, fake_storage, user_id=user, delete_identity=no_identity
    )
    assert (await coach.export_data(db_session, org_id=org))["coach_messages"] == []
    assert (await coach.export_data(db_session, org_id=org))[
        "coach_conversations"
    ] == []


async def test_the_sweeps_leave_a_review_alone_until_14_days_then_cancel_it(
    client, db_session, task_app, ada
):
    org = await org_of(client, ada)
    flow = await review_flow(client, ada)
    run_id = await parked(client, db_session, ada, flow, org)

    async def sweep(days_old: int) -> int:
        await db_session.execute(
            text("UPDATE flow_runs SET updated_at = :at WHERE id = :i"),
            {"at": datetime.now(UTC) - timedelta(days=days_old), "i": run_id},
        )
        await db_session.commit()
        return await flow_runs.fail_stale_runs(
            db_session, now=datetime.now(UTC), abandoned_after=timedelta(minutes=10)
        )

    assert await sweep(13) == 0
    run = await finish(client, db_session, ada, run_id, org)  # a stray delivery too
    assert run["status"] == "waiting"
    assert await sweep(15) == 1

    db_session.expire_all()
    run = (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()
    assert (run["status"], run["error_code"]) == ("cancelled", "review_expired")
    assert review_step(run)["error_code"] == "review_expired"
    assert await end_event(db_session, org, run_id) == ("error", "review_expired")
    assert (await _inbox_items(db_session, org))[-1][0] == (
        "F: review not done in 14 days, run cancelled."
    )
    assert (
        await decide(client, ada, run_id, flow, decision="approve")
    ).status_code == 409


async def test_with_no_room_to_park_the_run_fails_before_any_step_is_paid_for(
    client, db_session, task_app, ada, monkeypatch
):
    monkeypatch.setattr(flow_repo, "MAX_WAITING_RUNS_PER_ORG", 0)
    org = await org_of(client, ada)
    flow = await review_flow(client, ada)
    run = await finish(
        client, db_session, ada, await parked(client, db_session, ada, flow, org), org
    )
    assert run["error_code"] == "too_many_waiting"
    assert {s["status"] for s in run["steps"]} == {"pending"}
