"""Agent sessions on a work (Daybook B6): the step loop with the fake model, review and resume,
the limits, a crash between steps, and tenancy."""

import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.ai.prompts.session import FEATURE
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.modules.work import loop
from recruitai.modules.work.loop import Arg, Next
from tests.integration.test_flows import org_of

BASE = "/api/v1"
ECHO = registry.Tool(
    id="echo_test", pack="core", inputs=(("q", True),), outputs=("text",),
    description="Echo the query.",
)  # fmt: skip
SEND = registry.Tool(
    id="send_test", pack="messages", inputs=(("to", True),), outputs=("sent",),
    description="Send a message.", effect="outside", target="to",
)  # fmt: skip


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, str]]:
    """Two test tools: a read (echo) and an outside effect (send) that records what it sent."""
    out: list[dict[str, str]] = []

    async def echo(call: registry.Call) -> dict[str, str]:
        return {"text": f"echo {call.get('q')}"}

    async def send(call: registry.Call) -> dict[str, str]:
        out.append(dict(call.values))
        return {"sent": "yes"}

    for tool, handler in ((ECHO, echo), (SEND, send)):
        monkeypatch.setitem(registry._TOOLS, tool.id, tool)
        monkeypatch.setitem(registry._HANDLERS, tool.id, handler)
    return out


def pick(tool: str, **inputs: str) -> Next:
    return Next(
        done=False, tool=tool, inputs=[Arg(name=k, value=v) for k, v in inputs.items()]
    )


def answer(text: str) -> Next:
    return Next(done=True, answer=text)


async def start(client, who, message: str = "Summarise the paper") -> tuple[UUID, UUID]:
    work = await client.post(f"{BASE}/works", headers=who, json={"title": "Paper"})
    assert work.status_code == 201, work.text
    r = await client.post(
        f"{BASE}/works/{work.json()['id']}/sessions",
        headers=who,
        json={"message": message},
    )
    assert r.status_code == 202, r.text
    return await org_of(client, who), UUID(r.json()["session_id"])


async def run(db: AsyncSession, llm, org: UUID, sid: UUID) -> int:
    """Run steps like the worker would, until the session stops queueing; the steps run."""
    ran = 1
    while await loop.step(db, llm, org_id=org, session_id=sid):
        ran += 1
    return ran


async def state(db: AsyncSession, sid: UUID) -> tuple[tuple, list[tuple]]:
    session = (
        await db.execute(
            text(
                "SELECT status, reason, stopped_by, ai_uses FROM sessions WHERE id = :s"
            ),
            {"s": sid},
        )
    ).one()
    steps = (
        await db.execute(
            text(
                "SELECT n, state, tool_id, reason FROM session_steps WHERE session_id = :s ORDER BY n"
            ),
            {"s": sid},
        )
    ).all()
    return tuple(session), [tuple(s) for s in steps]


async def test_three_steps_to_done_streamed_and_private(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, bob
):
    org, sid = await start(client, ada)
    for plan in (
        pick("echo_test", q="one"),
        pick("echo_test", q="two"),
        answer("Done."),
    ):
        fake_llm.queue(FEATURE, plan)

    assert await run(db_session, fake_llm, org, sid) == 3
    assert await state(db_session, sid) == (
        ("done", "ok", None, 3),
        [
            (1, "ok", "echo_test", "ok"),
            (2, "ok", "echo_test", "ok"),
            (3, "ok", None, "ok"),
        ],
    )
    # the model saw the first step's answer when it planned the second
    assert "echo one" in " ".join(p.text for p in fake_llm.calls[1].parts)
    reply = await db_session.scalar(
        text("SELECT text FROM work_messages WHERE session_id = :s AND role = 'agent'"),
        {"s": sid},
    )
    assert reply == "Done."

    url = f"{BASE}/runs/session/{sid}/events"
    r = await client.get(url, headers=ada)
    events = [json.loads(x[6:]) for x in r.text.splitlines() if x.startswith("data: ")]
    assert [(e["step"]["title"], e["step"]["state"]) for e in events] == [
        ("plan", "running"), ("echo_test", "running"), ("echo_test", "ok"),
        ("plan", "running"), ("echo_test", "running"), ("echo_test", "ok"),
        ("plan", "running"), ("answer", "ok"),
    ]  # fmt: skip
    assert events[-1]["type"] == "done"
    # another org cannot see the stream, the work or start a session on it
    assert (await client.get(url, headers=bob)).status_code == 404
    work_id = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    other = await client.post(
        f"{BASE}/works/{work_id}/sessions", headers=bob, json={"message": "hi"}
    )
    assert other.status_code == 404
    assert (await client.post(f"{BASE}/works", json={"title": "x"})).status_code == 401


async def test_review_pauses_and_approve_continues_from_step_4(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    org, sid = await start(client, ada)
    user = await db_session.scalar(
        text("SELECT user_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    for plan in (
        pick("echo_test", q="a"),
        pick("echo_test", q="b"),
        pick("send_test", to="x@example.test"),
    ):
        fake_llm.queue(FEATURE, plan)

    assert await run(db_session, fake_llm, org, sid) == 3
    assert (await state(db_session, sid))[0][:2] == ("waiting", "needs_review")
    assert sent == []  # nothing left the app before the person approved
    await db_session.execute(  # the person's wait does not count as the agent's time
        text(
            "UPDATE sessions SET started_at = now() - interval '1 hour' WHERE id = :s"
        ),
        {"s": sid},
    )

    assert await loop.approve(
        db_session, fake_llm, org_id=org, user_id=user, session_id=sid
    )
    with pytest.raises(loop.SessionNotWaiting):  # approving twice sends once
        await loop.approve(
            db_session, fake_llm, org_id=org, user_id=user, session_id=sid
        )
    assert sent == [{"to": "x@example.test"}]

    fake_llm.queue(FEATURE, answer("Sent."))
    assert await run(db_session, fake_llm, org, sid) == 1
    session, steps = await state(db_session, sid)
    assert session[0] == "done" and [s[:3] for s in steps] == [
        (1, "ok", "echo_test"), (2, "ok", "echo_test"), (3, "ok", "send_test"), (4, "ok", None),
    ]  # fmt: skip


async def test_each_limit_and_a_refusal_stop_the_session_with_their_reason(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, monkeypatch
):
    settings = get_settings()
    cases = [
        ({"session_max_steps": 1}, "cap_reached", "steps"),
        ({"session_max_ai_uses": 1}, "cap_reached", "ai_uses"),
        ({"session_max_eur": 0.03}, "cap_reached", "eur"),  # 2 model calls at 0.02 each
    ]
    for limits, reason, limit in cases:
        org, sid = await start(client, ada)
        fake_llm.queue(FEATURE, pick("echo_test", q="x"))
        with monkeypatch.context() as m:
            for name, value in limits.items():
                m.setattr(settings, name, value)
            assert await run(db_session, fake_llm, org, sid) == 2
        session, steps = await state(db_session, sid)
        assert session[:3] == ("failed", reason, limit), limits
        assert steps[-1][1:] == ("failed", None, reason)

    calls = len(fake_llm.calls)
    org, sid = await start(client, ada)
    await db_session.execute(
        text(
            "UPDATE sessions SET started_at = now() - interval '16 minutes' WHERE id = :s"
        ),
        {"s": sid},
    )
    assert await run(db_session, fake_llm, org, sid) == 1
    assert (await state(db_session, sid))[0][:3] == ("failed", "timeout", "minutes")
    assert len(fake_llm.calls) == calls  # stopped before paying for a plan

    # the gate refuses (agents paused): the session ends with the gate's reason, nothing sent
    await db_session.execute(
        text("UPDATE organizations SET agents_paused_at = now() WHERE id = :o"),
        {"o": org},
    )
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, pick("send_test", to="x@example.test"))
    await run(db_session, fake_llm, org, sid)
    assert (await state(db_session, sid))[0][:2] == ("failed", "paused") and sent == []


async def test_a_crash_never_repeats_a_paid_call(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, monkeypatch
):
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, pick("echo_test", q="x"))

    async def died(*args, **kwargs):
        raise RuntimeError("worker killed")

    with (
        monkeypatch.context() as m
    ):  # dies after the plan is stored, before the tool runs
        m.setattr(loop, "_act", died)
        with pytest.raises(RuntimeError):
            await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert (await state(db_session, sid))[1] == [(1, "planned", "echo_test", None)]

    # the job runs again: the stored plan is used, the tool runs, the next step is queued
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert len(fake_llm.calls) == 1

    # dies during the next model call: the re-run fails the step instead of paying again
    with monkeypatch.context() as m:
        m.setattr(fake_llm, "generate", died)
        with pytest.raises(RuntimeError):
            await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert not await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    session, steps = await state(db_session, sid)
    assert session[:2] == ("failed", "timeout") and steps[-1][:2] == (2, "failed")
    assert len(fake_llm.calls) == 1


async def test_unknown_work_or_agent_is_not_found(client, ada, task_app):
    missing = await client.post(
        f"{BASE}/works/{uuid4()}/sessions", headers=ada, json={"message": "hi"}
    )
    assert missing.status_code == 404
    work = (await client.post(f"{BASE}/works", headers=ada, json={"title": "T"})).json()
    other_agent = await client.post(
        f"{BASE}/works/{work['id']}/sessions", headers=ada,
        json={"message": "hi", "agent_id": str(uuid4())},
    )  # fmt: skip
    assert other_agent.status_code == 404
