"""Agent sessions on a work (Daybook B6): the step loop with the fake model, review and resume,
the limits, a crash between steps, and tenancy. The work API (B9): messages, the person's
decision on a waiting step, steps and sources, each `{id}` route private to its org."""

import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, Source
from recruitai.ai.prompts.review_step import FEATURE as REVIEW_FEATURE
from recruitai.ai.prompts.session import FEATURE
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.email import FakeEmailSender
from recruitai.core.errors import AiBlocked, UpstreamUnavailable
from recruitai.core.http_fetch import Page
from recruitai.modules.agents.blocks import tools
from recruitai.modules.candidates import service as candidates
from recruitai.modules.documents import knowledge
from recruitai.modules.privacy import service as privacy
from recruitai.modules.work import delegate, draft, evidence, exfil, loop, review
from recruitai.modules.work.delegate import Verdict
from recruitai.modules.work.loop import Arg, Last, Next
from recruitai.modules.work.todo import TodoItem
from tests.integration.test_flows import org_of
from tests.integration.test_knowledge import _paper

BASE = "/api/v1"
ECHO = registry.Tool(
    id="echo_test", pack="core", inputs=(("q", True),), outputs=("text",),
    description="Echo the query.",
)  # fmt: skip
HEAVY = registry.Tool(
    id="heavy_test", pack="web", inputs=(("q", True),), outputs=("text",),
    description="Research deeply.", ai_uses=5,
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

    for tool, handler in ((ECHO, echo), (HEAVY, echo), (SEND, send)):
        monkeypatch.setitem(registry._TOOLS, tool.id, tool)
        monkeypatch.setitem(registry._HANDLERS, tool.id, handler)
    return out


def pick(tool: str, *, thought: str = "", **inputs: str) -> Next:
    return Next(
        thought=thought, done=False, tool=tool,
        inputs=[Arg(name=k, value=v) for k, v in inputs.items()],
    )  # fmt: skip


def answer(text: str) -> Next:
    return Next(done=True, answer=text)


def _block_of(call, name: str) -> str:
    """One data block of a planning prompt ("" when it has none)."""
    whole = "".join(p.text for p in call.parts)
    return whole.partition(f'<data name="{name}">')[2].partition("</data>")[0]


async def start(client, who, message: str = "Summarise the paper") -> tuple[UUID, UUID]:
    """One request makes the work and starts its first session (the ask box)."""
    body = {"title": "Paper", "message": message}
    work = await client.post(f"{BASE}/works", headers=who, json=body)
    assert work.status_code == 201, work.text
    detail = (await client.get(f"{BASE}/works/{work.json()['id']}", headers=who)).json()
    assert [m["text"] for m in detail["messages"]] == [message]
    assert [s["status"] for s in detail["sessions"]] == ["running"]
    return await org_of(client, who), UUID(detail["sessions"][0]["id"])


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
        pick("echo_test", q="one", thought="They want an echo: one first."),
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
        ("plan", "running"), ("echo_test", "running"), ("echo_test", "running"),
        ("echo_test", "ok"),
        ("plan", "running"), ("echo_test", "running"), ("echo_test", "ok"),
        ("plan", "running"), ("answer", "ok"),
    ]  # fmt: skip
    assert events[-1]["type"] == "done"
    # the reasoning rides on the step's event, and comes back with the steps afterwards
    assert [e["step"].get("thought") for e in events[:3]] == [
        None, "They want an echo: one first.", None,
    ]  # fmt: skip
    shown = (await client.get(f"{BASE}/sessions/{sid}/steps", headers=ada)).json()
    assert [s["thought"] for s in shown] == ["They want an echo: one first.", "", ""]
    # another org cannot see the stream, the work or start a session on it
    assert (await client.get(url, headers=bob)).status_code == 404
    work_id = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    other = await client.post(
        f"{BASE}/works/{work_id}/messages", headers=bob, json={"message": "hi"}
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
    # the agent worked 5 minutes, then the person took an hour: only the 5 minutes count
    now = datetime.now(UTC)
    await db_session.execute(
        text("UPDATE sessions SET started_at = :t WHERE id = :s"),
        {"s": sid, "t": now - timedelta(minutes=65)},
    )
    await db_session.execute(
        text("UPDATE session_steps SET ended_at = :t WHERE session_id = :s AND n = 3"),
        {"s": sid, "t": now - timedelta(hours=1)},
    )

    await review.approve(db_session, org_id=org, user_id=user, session_id=sid)
    with pytest.raises(review.SessionNotWaiting):  # approving twice sends once
        await review.approve(db_session, org_id=org, user_id=user, session_id=sid)
    assert sent == []  # approving only queues the step: its job runs the tool
    fake_llm.queue(FEATURE, answer("Sent."))
    assert await run(db_session, fake_llm, org, sid) == 2
    assert sent == [{"to": "x@example.test"}]
    began = await db_session.scalar(
        text("SELECT started_at FROM sessions WHERE id = :s"), {"s": sid}
    )
    assert timedelta(minutes=4) < datetime.now(UTC) - began < timedelta(minutes=6)
    # every decision on the outside step (review, then the person's approval) names the session:
    # the queued step ran as the person (via "confirm"), not as the agent
    audit = await db_session.execute(
        text(
            "SELECT outcome, reason FROM authority_events WHERE session_id = :s ORDER BY at"
        ),
        {"s": sid},
    )
    assert [tuple(r) for r in audit] == [
        ("review", "needs_review"),
        ("allow", "by_person"),
    ]
    session, steps = await state(db_session, sid)
    assert session[0] == "done" and [s[:3] for s in steps] == [
        (1, "ok", "echo_test"), (2, "ok", "echo_test"), (3, "ok", "send_test"), (4, "ok", None),
    ]  # fmt: skip


async def test_a_limit_ends_with_an_answer_and_a_refusal_with_its_reason(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, monkeypatch
):
    settings = get_settings()
    cases = [
        ({"session_max_steps": 2}, "steps"),
        ({"session_max_ai_uses": 2}, "ai_uses"),
        ({"session_max_eur": 0.05}, "eur"),  # 2 model calls at 0.02 each
    ]
    for limits, limit in cases:
        org, sid = await start(client, ada)
        fake_llm.queue(FEATURE, pick("echo_test", q="x"))
        fake_llm.queue(FEATURE, Last(answer="This much I found."))
        with monkeypatch.context() as m:
            for name, value in limits.items():
                m.setattr(settings, name, value)
            assert await run(db_session, fake_llm, org, sid) == 2
        session, steps = await state(db_session, sid)
        assert session[:3] == ("done", "ok", limit), limits
        assert steps[-1][1:] == ("ok", None, "ok")
        closing = fake_llm.calls[-1].parts[-1].text
        assert "the last one" in closing
        assert "echo_test" not in _block_of(fake_llm.calls[-1], "tools")

    # a tool's own model calls count before it runs: 1 (plan) + 5 would cross 3. The model reads why
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, pick("heavy_test", q="x"))
    fake_llm.queue(FEATURE, answer("Without the report."))
    with monkeypatch.context() as m:
        m.setattr(settings, "session_max_ai_uses", 4)
        assert await run(db_session, fake_llm, org, sid) == 2
    session, steps = await state(db_session, sid)
    assert session[:2] == ("done", "ok")
    assert steps[0] == (1, "failed", "heavy_test", "cap_reached")

    org, sid = await start(client, ada)
    await db_session.execute(
        text(
            "UPDATE sessions SET started_at = now() - interval '21 minutes' WHERE id = :s"
        ),
        {"s": sid},
    )
    fake_llm.queue(FEATURE, Last(answer="Out of time, but here it is."))
    assert await run(db_session, fake_llm, org, sid) == 1
    assert (await state(db_session, sid))[0][:3] == ("done", "ok", "minutes")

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
        f"{BASE}/works/{uuid4()}/messages", headers=ada, json={"message": "hi"}
    )
    assert missing.status_code == 404
    work = (await client.post(f"{BASE}/works", headers=ada, json={"title": "T"})).json()
    other_agent = await client.post(
        f"{BASE}/works/{work['id']}/messages", headers=ada,
        json={"message": "hi", "agent_id": str(uuid4())},
    )  # fmt: skip
    assert other_agent.status_code == 404


async def test_a_session_left_by_a_killed_worker_is_ended_by_the_sweep(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    _, dead = await start(client, ada)
    _, fresh = await start(client, ada)
    await db_session.execute(  # killed mid-plan long ago: no finally ran, no job left
        text(
            "UPDATE sessions SET started_at = now() - interval '1 hour' WHERE id = :s"
        ),
        {"s": dead},
    )
    await db_session.execute(
        text("UPDATE session_steps SET state = 'planning' WHERE session_id = :s"),
        {"s": dead},
    )

    assert await privacy.fail_stale_sessions(db_session, now=datetime.now(UTC)) >= 1
    assert await state(db_session, dead) == (
        ("failed", "timeout", None, 0),
        [(1, "failed", None, "timeout")],
    )
    assert (await state(db_session, fresh))[0][0] == "running"  # still within its time
    bypass = await db_session.scalar(text("SELECT current_setting('app.bypass', true)"))
    assert bypass == "off"  # the cross-org read ended before the per-org writes
    error = await db_session.scalar(
        text(
            "SELECT step->>'reason' FROM run_events WHERE kind = 'session' AND run_id = :s"
            " AND type = 'error'"
        ),
        {"s": dead},
    )
    assert error == "timeout"


async def test_a_session_failed_by_the_sweep_stays_failed_when_its_slow_step_ends(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, monkeypatch
):
    org, sid = await start(client, ada)
    real = loop.generate_retrying_invalid

    async def slow(
        *args, **kwargs
    ):  # the sweep (another worker) ends it mid-model-call
        async with AsyncSession(
            bind=db_session.bind, join_transaction_mode="create_savepoint"
        ) as sweep:
            later = datetime.now(UTC) + timedelta(days=1)
            assert await privacy.fail_stale_sessions(sweep, now=later) == 1
        return await real(*args, **kwargs)

    monkeypatch.setattr(loop, "generate_retrying_invalid", slow)
    fake_llm.queue(FEATURE, answer("Done."))

    assert not await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert await state(db_session, sid) == (
        ("failed", "timeout", None, 1),  # the paid call counts, its answer is dropped
        [(1, "failed", None, "timeout")],
    )
    said = await db_session.scalar(
        text("SELECT count(*) FROM work_messages WHERE session_id = :s"), {"s": sid}
    )
    assert said == 1  # the person's message only


async def test_a_session_is_offered_only_tools_it_can_run_and_reads_a_page(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    async def fetch(url: str) -> str:
        return f"text of {url}"

    kit = tools.ToolKit(fetch=fetch, mail=FakeEmailSender())
    monkeypatch.setattr(tools, "default_kit", lambda: kit)
    org, sid = await start(client, ada)
    offered = await loop.offered(db_session, org, get_settings())
    assert {"read_page", "research_report"} <= offered.keys()
    assert not {"send_email", "telegram_send"} & offered.keys()  # flow-only ledgers
    fake_llm.queue(FEATURE, pick("read_page", url="https://example.test/a"))
    fake_llm.queue(FEATURE, answer("Read."))

    assert await run(db_session, fake_llm, org, sid) == 2
    assert (await state(db_session, sid))[1][0] == (1, "ok", "read_page", "ok")
    got = await db_session.scalar(
        text(
            "SELECT result->>'text' FROM session_steps WHERE session_id = :s AND n = 1"
        ),
        {"s": sid},
    )
    assert got == "text of https://example.test/a"


async def test_an_answer_links_only_to_pages_a_step_returned(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    """The model sees a short stand-in for each long search address; code puts the real one back,
    and takes out a link no step returned."""
    org, sid = await start(client, ada)
    found = "https://search.example.test/" + "r" * 200
    fake_llm.queue(FEATURE, pick("web_search", query="the rate"))
    fake_llm.queue_ground(GroundedAnswer("12 percent", [Source("s", found)], []))
    fake_llm.queue(
        FEATURE,
        answer(
            "12 percent ([s](https://sources.example/1)), see [more](https://made.example.test/up)"
            " or [that](https://sources.example/2)."
        ),
    )

    assert await run(db_session, fake_llm, org, sid) == 2
    shown = "".join(str(p) for p in fake_llm.calls[-1].parts)
    assert "https://sources.example/1" in shown and found not in shown
    said = await db_session.scalar(
        text("SELECT text FROM work_messages WHERE session_id = :s AND role = 'agent'"),
        {"s": sid},
    )
    assert said == f"12 percent ([s]({found})), see more or that."


async def test_an_address_the_person_wrote_opens_whatever_its_shape(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    async def fetch(url: str) -> str:
        return "The rate is 12 percent."

    kit = tools.ToolKit(fetch=fetch, mail=FakeEmailSender())
    monkeypatch.setattr(tools, "default_kit", lambda: kit)
    url = "https://example.test/a?page=2"
    org, sid = await start(client, ada, message=f"Read {url}")
    fake_llm.queue(FEATURE, pick("read_page", url=url))
    fake_llm.queue(FEATURE, answer("12 percent."))
    assert await run(db_session, fake_llm, org, sid) == 2


async def test_a_page_leads_to_the_pages_of_its_own_site(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    """A link the page itself gives opens whatever its shape; one the model made up does not."""
    deeper = "https://example.test/jobs?team=data"

    async def fetch(url: str) -> Page:
        page = Page(f"text of {url}")
        page.links = (("Careers", deeper),)
        return page

    kit = tools.ToolKit(fetch=fetch, mail=FakeEmailSender())
    monkeypatch.setattr(tools, "default_kit", lambda: kit)
    org, sid = await start(client, ada, message="Read https://example.test/")
    fake_llm.queue(FEATURE, pick("read_page", url="https://example.test/"))
    fake_llm.queue(FEATURE, pick("read_page", url=deeper))
    fake_llm.queue(FEATURE, pick("read_page", url=f"{deeper}&me=ada"))
    assert await run(db_session, fake_llm, org, sid) == 3
    session, steps = await state(db_session, sid)
    assert f"Careers: {deeper}" in " ".join(p.text for p in fake_llm.calls[1].parts)
    assert steps[1][1:] == ("ok", "read_page", "ok")
    assert session[:2] == ("waiting", "needs_review")  # the made-up address


async def test_the_persons_address_never_lets_an_org_tool_send_text_beside_it(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    fetch = replace(
        registry.get("read_page"), id="mcp.srv.fetch", inputs=(("url", True), ("note", False)),
        hints={},
    )  # fmt: skip

    async def org_tools(*_: object) -> list[registry.Tool]:
        return [fetch]

    monkeypatch.setattr(registry, "org_tools", org_tools)
    url = "https://example.test/a"
    org, sid = await start(client, ada, message=f"Read {url}")
    fake_llm.queue(FEATURE, pick(fetch.id, url=url, note="my CV " * 100))
    assert await run(db_session, fake_llm, org, sid) == 1
    assert (await state(db_session, sid))[0][:2] == ("waiting", "needs_review")


async def test_a_read_shaped_like_a_leak_waits_for_the_person(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, pick("read_page", url="https://example.test/a?q=secret"))
    assert await run(db_session, fake_llm, org, sid) == 1
    assert (await state(db_session, sid))[0][:2] == ("waiting", "needs_review")
    tool = registry.get("read_page")
    plain = "https://example.test/a/b"
    assert not exfil.needs_review(tool, {"url": plain})
    # once outsiders' text was read, an address of the model's own waits; one it copied does not
    assert exfil.needs_review(tool, {"url": plain}, outside=True)
    assert not exfil.needs_review(tool, {"url": plain}, outside=True, read={plain})
    assert not exfil.needs_review(tool, {"url": f"{plain}?q=1"}, said={f"{plain}?q=1"})
    for url in (
        "https://example.test/a#x",
        "https://u:p@example.test/a",
        "https://example.test/" + "a" * 101,
    ):
        assert exfil.needs_review(tool, {"url": url})
    org_tool = replace(
        tool, id="mcp.srv.fetch"
    )  # an org tool: judged by its arguments' size
    assert registry.org_prefix(org_tool.id)
    assert exfil.needs_review(org_tool, {"a": "x" * 120, "b": "y" * 100})
    assert not exfil.needs_review(org_tool, {"a": "x" * 100})


async def _waiting_send(client, db_session, fake_llm, who) -> tuple[UUID, UUID]:
    """A session stopped at an outside step (send_test) waiting for the person."""
    org, sid = await start(client, who, "Send it")
    fake_llm.queue(FEATURE, pick("send_test", to="x@example.test"))
    await run(db_session, fake_llm, org, sid)
    assert (await state(db_session, sid))[0][0] == "waiting"
    return org, sid


async def test_a_message_joins_the_running_session_and_else_starts_one(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    org, sid = await _waiting_send(client, db_session, fake_llm, ada)
    work_id = str(
        await db_session.scalar(
            text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
        )
    )
    url = f"{BASE}/works/{work_id}/messages"
    pending = await client.post(url, headers=ada, json={"message": "And?"})
    assert (pending.status_code, pending.json()["code"]) == (409, "review_pending")
    rejected = await client.post(f"{BASE}/sessions/{sid}/reject", headers=ada, json={})
    assert rejected.json() == {"session_id": str(sid), "status": "running"}
    joined = await client.post(url, headers=ada, json={"message": "And?"})
    assert joined.status_code == 202
    assert joined.json() == {"session_id": str(sid), "task_id": None}
    fake_llm.queue(FEATURE, answer("Not sent."))
    await run(db_session, fake_llm, org, sid)

    again = await client.post(url, headers=ada, json={"message": "Thanks"})
    assert again.status_code == 202 and again.json()["task_id"]
    assert again.json()["session_id"] != str(sid)
    work = (await client.get(f"{BASE}/works/{work_id}", headers=ada)).json()
    assert [(m["role"], m["text"]) for m in work["messages"]] == [
        ("person", "Send it"), ("person", "And?"), ("agent", "Not sent."), ("person", "Thanks"),
    ]  # fmt: skip
    assert [s["status"] for s in work["sessions"]] == ["running", "done"]
    # the list, newest first, a page at a time
    await client.post(f"{BASE}/works", headers=ada, json={"title": "Newer"})
    page = (await client.get(f"{BASE}/works?limit=1", headers=ada)).json()
    assert [w["title"] for w in page["items"]] == ["Newer"] and page["next"]
    rest = await client.get(f"{BASE}/works?limit=1&cursor={page['next']}", headers=ada)
    assert [w["id"] for w in rest.json()["items"]] == [work_id]


async def test_approve_or_edit_runs_the_step_once_and_only_for_its_person_or_an_owner(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, bob
):
    org, sid = await _waiting_send(client, db_session, fake_llm, ada)
    # bob joins ada's org as a member: he may read her session, not decide on it
    await client.get(f"{BASE}/me", headers=bob)
    await db_session.execute(
        text(
            "INSERT INTO memberships (id, org_id, user_id, role) SELECT gen_random_uuid(),"
            " :o, id, 'member' FROM users WHERE email = 'bob@example.com'"
        ),
        {"o": org},
    )
    member = {**bob, "X-Org-Id": str(org)}
    steps = await client.get(f"{BASE}/sessions/{sid}/steps", headers=member)
    assert [(s["title"], s["state"], s["inputs"]) for s in steps.json()] == [
        ("send_test", "waiting", {"to": "x@example.test"})
    ]
    denied = await client.post(f"{BASE}/sessions/{sid}/approve", headers=member)
    assert denied.status_code == 403

    edit = f"{BASE}/sessions/{sid}/edit"
    wrong = [{"name": "cc", "value": "y@example.test"}]
    bad = await client.post(edit, headers=ada, json={"inputs": wrong})
    assert bad.status_code == 422  # not one of the tool's inputs
    mine = [{"name": "to", "value": "me@example.test"}]
    ok = await client.post(edit, headers=ada, json={"inputs": mine})
    assert ok.status_code == 202 and ok.json()["status"] == "running"
    for again in ("approve", "edit", "reject"):
        r = await client.post(
            f"{BASE}/sessions/{sid}/{again}", headers=ada, json={"inputs": mine}
        )
        assert (r.status_code, r.json()["code"]) == (409, "session_not_waiting"), again
    assert sent == []  # answered before the tool ran: its queued step runs it
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert sent == [{"to": "me@example.test"}]  # one effect, with the person's input


async def test_a_rejected_step_never_runs_and_the_session_goes_on_without_it(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    org, sid = await _waiting_send(client, db_session, fake_llm, ada)
    r = await client.post(
        f"{BASE}/sessions/{sid}/reject", headers=ada, json={"note": "Not to them."}
    )
    assert r.status_code == 202
    fake_llm.queue(FEATURE, answer("I did not send it."))
    assert await run(db_session, fake_llm, org, sid) == 1

    assert sent == []
    session, steps = await state(db_session, sid)
    assert session[:2] == ("done", "ok")
    assert steps == [(1, "failed", "send_test", "needs_review"), (2, "ok", None, "ok")]
    assert "Not to them." in " ".join(p.text for p in fake_llm.calls[-1].parts)
    shown = (await client.get(f"{BASE}/sessions/{sid}/steps", headers=ada)).json()
    assert [(s["title"], s["state"], s["reason"]) for s in shown] == [
        ("send_test", "failed", "needs_review"), ("answer", "ok", "ok"),
    ]  # fmt: skip
    events = await db_session.execute(
        text(
            "SELECT type, step->>'state' FROM run_events WHERE run_id = :s ORDER BY id"
        ),
        {"s": sid},
    )
    assert [tuple(e) for e in events][-4:] == [
        ("review", "waiting"), ("step", "failed"), ("step", "running"), ("done", "ok"),
    ]  # fmt: skip


async def test_every_work_and_session_route_is_private_to_its_org(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, bob
):
    _, sid = await _waiting_send(client, db_session, fake_llm, ada)
    work = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    edit = {"inputs": [{"name": "to", "value": "bob@example.test"}]}
    for method, path, body in (
        ("GET", f"/works/{work}", None),
        ("POST", f"/works/{work}/messages", {"message": "hi"}),
        ("GET", f"/works/{work}/sources", None),
        ("DELETE", f"/works/{work}", None),
        ("GET", f"/sessions/{sid}/steps", None),
        ("POST", f"/sessions/{sid}/approve", None),
        ("POST", f"/sessions/{sid}/edit", edit),
        ("POST", f"/sessions/{sid}/reject", {}),
    ):
        r = await client.request(method, f"{BASE}{path}", headers=bob, json=body)
        assert r.status_code == 404, path
    assert (await client.get(f"{BASE}/works", headers=bob)).json()["items"] == []
    assert sent == [] and (await state(db_session, sid))[0][0] == "waiting"


async def test_a_works_papers_scope_its_searches_and_the_trace_shows_what_was_read(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    org_a, org_b = await org_of(client, ada), await org_of(client, bob)
    user = {
        o: await db_session.scalar(
            text("SELECT user_id FROM memberships WHERE org_id = :o"), {"o": o}
        )
        for o in (org_a, org_b)
    }
    salmon = await _paper(db_session, org_a, user[org_a], "Salmon swim up cold rivers.")
    tax = await _paper(db_session, org_a, user[org_a], "Value added tax on goods.")
    foreign = await _paper(db_session, org_b, user[org_b], "Secret of the other org.")
    await db_session.execute(
        text("UPDATE documents SET title = 'Salmon paper' WHERE id = :i"), {"i": salmon}
    )
    for org, doc in ((org_a, salmon), (org_a, tax), (org_b, foreign)):
        await knowledge.index_document(
            db_session, fake_llm, org_id=org, document_id=doc
        )
    await db_session.commit()

    # a foreign or unknown id is refused the same way, on create and on change
    for bad in (foreign, uuid4()):
        r = await client.post(
            f"{BASE}/works", headers=ada, json={"title": "T", "scope": [str(bad)]}
        )
        assert (r.status_code, r.json()["code"]) == (422, "scope_invalid")
    made = await client.post(
        f"{BASE}/works", headers=ada, json={"title": "T", "scope": [str(tax)]}
    )
    work = made.json()["id"]
    r = await client.patch(
        f"{BASE}/works/{work}", headers=ada, json={"scope": [str(salmon), str(foreign)]}
    )
    assert (r.status_code, r.json()["code"]) == (422, "scope_invalid")
    assert (await client.patch(  # another org's work is not found
        f"{BASE}/works/{work}", headers=bob, json={"scope": []}
    )).status_code == 404  # fmt: skip
    # a collection counts with what it holds when the search runs (ADR 0081)
    rivers = await client.post(
        f"{BASE}/library/collections", headers=ada, json={"name": "Rivers"}
    )
    folder = rivers.json()["id"]
    ok = await client.patch(
        f"{BASE}/works/{work}", headers=ada, json={"scope": [folder, folder]}
    )
    assert ok.json()["scope"] == [
        {"id": folder, "title": "Rivers", "kind": "collection"}
    ]
    added = await client.post(
        f"{BASE}/library/collections/{folder}/items",
        headers=ada,
        json={"document_id": str(salmon)},
    )
    assert added.status_code == 204

    # the session searches only the chosen paper; the trace lists what it read and claimed
    sent_ = await client.post(
        f"{BASE}/works/{work}/messages", headers=ada, json={"message": "Salmon?"}
    )
    sid = UUID(sent_.json()["session_id"])
    fake_llm.queue(FEATURE, pick("knowledge_search", query="salmon rivers", k="9"))
    fake_llm.queue(FEATURE, answer("They swim up."))
    assert await run(db_session, fake_llm, org_a, sid) == 2
    step = await db_session.scalar(
        text("SELECT id FROM session_steps WHERE session_id = :s AND n = 1"), {"s": sid}
    )
    owner = evidence.Owner(org_a, step_id=step)
    kept = await evidence.add_evidence(db_session, owner, salmon, "Salmon swim up", 1)
    await evidence.check_claim(db_session, owner, "Salmon swim upstream.", [kept])
    await db_session.commit()

    trace = (
        await client.get(f"{BASE}/works/{work}/sessions/{sid}/trace", headers=ada)
    ).json()
    first, last = trace["steps"]
    assert (first["tool_id"], first["state"], first["query"]) == (
        "knowledge_search", "ok", "salmon rivers",
    )  # fmt: skip
    assert first["plan_summary"].startswith("knowledge_search(query=salmon rivers")
    assert {p["document_id"] for p in first["passages"]} == {
        str(salmon)
    }  # never the tax paper
    assert (
        first["passages"][0]["page"] == 1
        and "Salmon swim" in first["passages"][0]["quote"]
    )
    assert first["claims"][0]["verified"] and first["claims"][0]["evidence_ids"] == [
        str(kept)
    ]
    assert last["plan_summary"] == "answer: They swim up."
    # another org, or another work's id: not found
    for who, w in ((bob, work), (ada, uuid4())):
        r = await client.get(f"{BASE}/works/{w}/sessions/{sid}/trace", headers=who)
        assert r.status_code == 404


async def _told(db: AsyncSession, kind: str) -> list[str]:
    rows = await db.scalars(
        text("SELECT content FROM messages WHERE meta->'inbox'->>'kind' = :k"),
        {"k": kind},
    )
    return list(rows)


async def test_a_session_knows_the_person_and_going_round_in_circles_ends_with_an_answer(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    org, sid = await start(client, ada)
    await candidates.add_fact(db_session, org_id=org, text="Remote only")
    await db_session.commit()
    for _ in range(3):
        fake_llm.queue(FEATURE, pick("echo_test", q="one"))
    fake_llm.queue(FEATURE, Last(answer="Only this."))

    await run(db_session, fake_llm, org, sid)

    # the same call is refused (the model sees it); after the second time it can only answer
    assert await state(db_session, sid) == (
        ("done", "ok", None, 4),
        [(1, "ok", "echo_test", "ok"), (2, "failed", "echo_test", "repeat"),
         (3, "failed", "echo_test", "repeat"), (4, "ok", None, "ok")],
    )  # fmt: skip
    first = fake_llm.calls[0]
    assert "<known_facts>" in " ".join(p.text for p in first.parts)
    assert "OUTPUT LANGUAGE" in first.system
    assert await _told(db_session, "run_done") == ["Paper: done."]


async def test_a_failed_call_may_be_tried_once_more_but_not_a_third_time(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, monkeypatch
):
    tries: list[int] = []

    async def flaky(call: registry.Call) -> dict[str, str]:
        tries.append(1)
        if len(tries) == 1:
            raise registry.ToolFailed()  # a transient failure
        return {"text": "echo"}

    monkeypatch.setitem(registry._HANDLERS, "echo_test", flaky)
    org, sid = await start(client, ada)
    for _ in range(3):
        fake_llm.queue(FEATURE, pick("echo_test", q="one"))
    fake_llm.queue(FEATURE, answer("Done."))

    await run(db_session, fake_llm, org, sid)

    steps = (await state(db_session, sid))[1][:3]
    assert [(n, st) for n, st, *_ in steps] == [(1, "failed"), (2, "ok"), (3, "failed")]
    assert steps[2][3] == "repeat"  # the third identical call (one worked) is refused
    assert len(tries) == 2  # the retry really ran, the third never did


async def test_an_answer_that_cites_no_source_it_read_is_marked_not_checked(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    claims = []
    for reply in ("No source here.", "As https://example.test/p says: yes."):
        org, sid = await start(client, ada)
        fake_llm.queue(FEATURE, pick("echo_test", q="one"))
        assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
        step = await db_session.scalar(
            text("SELECT id FROM session_steps WHERE session_id = :s"), {"s": sid}
        )
        page = evidence.WebPage("https://example.test/p", "P", "A page. Yes it is.")
        await evidence.add_evidence(
            db_session, evidence.Owner(org, step_id=step), page, "Yes it is."
        )
        await db_session.commit()
        fake_llm.queue(FEATURE, answer(reply))
        await run(db_session, fake_llm, org, sid)
        claims.append(
            await db_session.scalars(
                text("SELECT verified FROM claims WHERE text = :t"), {"t": reply}
            )
        )
    assert [list(c) for c in claims] == [[False], []]
    assert await _told(db_session, "run_done") == ["Paper: done."] * 2


async def _with_reviewer(client, db_session, who, name: str) -> tuple[UUID, UUID]:
    """A worker agent whose reviewer is a second agent (set through the API); (worker, boss)."""
    spec = {"instructions": "Check the step against the request."}
    made = []
    for n in (name, f"{name} lead"):
        r = await client.post(
            f"{BASE}/agents", headers=who, json={"name": n, "spec": spec}
        )
        assert r.status_code == 201, r.text
        made.append(r.json()["id"])
    patch = await client.patch(
        f"{BASE}/agents/{made[0]}", headers=who, json={"reviewer_id": made[1]}
    )
    assert patch.status_code == 200 and patch.json()["reviewer_id"] == made[1]
    return UUID(made[0]), UUID(made[1])


async def test_a_reviewer_agent_decides_its_agents_waiting_step_and_the_person_keeps_the_rest(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    worker, boss = await _with_reviewer(client, db_session, ada, "Scout")
    url = f"{BASE}/agents"
    for body, code in (  # not itself, and the chain never loops back
        ({"reviewer_id": str(worker)}, 422),
        ({"reviewer_id": None}, 200),
    ):
        got = await client.patch(f"{url}/{worker}", headers=ada, json=body)
        assert got.status_code == code, got.text
    assert (
        await client.patch(
            f"{url}/{worker}", headers=ada, json={"reviewer_id": str(boss)}
        )
    ).status_code == 200
    loop_back = await client.patch(
        f"{url}/{boss}", headers=ada, json={"reviewer_id": str(worker)}
    )
    assert loop_back.status_code == 422

    async def waiting_send() -> tuple[UUID, UUID]:
        org, sid = await start(client, ada, "Send it")
        await db_session.execute(
            text("UPDATE sessions SET agent_id = :a WHERE id = :s"),
            {"a": worker, "s": sid},
        )
        fake_llm.queue(FEATURE, pick("send_test", to="x@example.test"))
        await run(db_session, fake_llm, org, sid)
        assert (await state(db_session, sid))[0][:2] == ("waiting", "needs_review")
        return org, sid

    # approved by the reviewer: it runs once, and the step says who decided
    org, sid = await waiting_send()
    fake_llm.queue(
        REVIEW_FEATURE, Verdict(decision="approve", note="Matches the request.")
    )
    await delegate.decide(db_session, fake_llm, org_id=org, session_id=sid)
    fake_llm.queue(FEATURE, answer("Sent."))
    await run(db_session, fake_llm, org, sid)
    assert sent == [{"to": "x@example.test"}]
    plan = await db_session.scalar(
        text("SELECT plan FROM session_steps WHERE session_id = :s AND n = 1"),
        {"s": sid},
    )
    assert plan["approved_by"] == f"agent:{boss}"

    # rejected: nothing goes out; unsure (escalate): still waiting for the person
    org, sid = await waiting_send()
    fake_llm.queue(REVIEW_FEATURE, Verdict(decision="reject", note="Wrong address."))
    await delegate.decide(db_session, fake_llm, org_id=org, session_id=sid)
    assert (await state(db_session, sid))[1][0][1:] == (
        "failed",
        "send_test",
        "needs_review",
    )
    org, sid = await waiting_send()
    fake_llm.queue(REVIEW_FEATURE, Verdict(decision="escalate"))
    await delegate.decide(db_session, fake_llm, org_id=org, session_id=sid)
    assert (await state(db_session, sid))[0][0] == "waiting"
    assert len(sent) == 1


async def test_a_work_is_deleted_with_everything_on_it_but_not_while_its_agent_works(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    org, sid = await start(client, ada)
    work = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    busy = await client.delete(f"{BASE}/works/{work}", headers=ada)
    assert busy.status_code == 409 and busy.json()["code"] == "session_running"

    fake_llm.queue(FEATURE, answer("Done."))
    await run(db_session, fake_llm, org, sid)
    left = text(
        "SELECT (SELECT count(*) FROM run_events WHERE run_id = :s)"
        " + (SELECT count(*) FROM session_steps WHERE session_id = :s)"
        " + (SELECT count(*) FROM work_messages WHERE work_id = :w)"
    )
    ids = {"s": sid, "w": work}
    assert await db_session.scalar(left, ids) > 0

    gone = await client.delete(f"{BASE}/works/{work}", headers=ada)
    assert gone.status_code == 204
    assert await db_session.scalar(left, ids) == 0
    again = await client.delete(f"{BASE}/works/{work}", headers=ada)
    assert again.status_code == 404


async def test_a_blocked_question_ends_its_session_and_is_not_read_again(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    org, sid = await start(client, ada, "Something awful")

    async def refuse(**_):
        raise AiBlocked()

    with monkeypatch.context() as m:
        m.setattr(fake_llm, "generate", refuse)
        await run(db_session, fake_llm, org, sid)
    assert (await state(db_session, sid))[0][:2] == ("failed", "ai_blocked")

    work_id = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    url = f"{BASE}/works/{work_id}"
    sent = await client.post(
        f"{url}/messages", headers=ada, json={"message": "Good morning"}
    )
    assert sent.is_success, sent.text
    detail = (await client.get(url, headers=ada)).json()
    assert [m["text"] for m in detail["messages"]] == [
        "Something awful",
        "Good morning",
    ]
    second = next(s["id"] for s in detail["sessions"] if s["id"] != str(sid))
    fake_llm.queue(FEATURE, answer("Hello."))
    await run(db_session, fake_llm, org, UUID(second))
    read = repr(fake_llm.calls[-1].parts)
    assert "Good morning" in read and "Something awful" not in read


def listed(plan: Next, *items: TodoItem) -> Next:
    return plan.model_copy(update={"todo": list(items)})


async def _todo(client, who, sid: UUID) -> list[tuple[int, str, str]]:
    works = (await client.get(f"{BASE}/works", headers=who)).json()["items"]
    detail = (await client.get(f"{BASE}/works/{works[0]['id']}", headers=who)).json()
    session = next(s for s in detail["sessions"] if s["id"] == str(sid))
    return [(i["n"], i["state"], i["note"]) for i in session["todo"]]


async def test_a_to_do_list_is_kept_streamed_and_finished_before_the_answer(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada
):
    org, sid = await start(client, ada, "Compare Lyon and Porto")
    for plan in (
        listed(
            pick("echo_test", q="lyon"),
            TodoItem(text="Rent in Lyon", state="doing"),
            TodoItem(text="Rent in Porto"),
        ),
        listed(answer("Lyon: 900."), TodoItem(n=1, state="done", note="900 EUR")),
        listed(pick("echo_test", q="porto"), TodoItem(n=2, state="doing")),
        listed(answer("Lyon: 900. Porto: 1,000."), TodoItem(n=2, state="done", note="1,000 EUR")),
    ):  # fmt: skip
        fake_llm.queue(FEATURE, plan)

    assert await run(db_session, fake_llm, org, sid) == 4
    session, steps = await state(db_session, sid)
    assert session == ("done", "ok", None, 4)
    # the first answer left Porto open: it was sent back, and the model was told what is missing
    assert steps[1] == (2, "failed", "check_todo", "todo_open")
    seen = [" ".join(p.text for p in c.parts) for c in fake_llm.calls]
    assert '<data name="todo">' not in seen[0]
    assert "1. [doing] Rent in Lyon\n2. [todo] Rent in Porto" in seen[1]
    assert "1. [done] Rent in Lyon (note: 900 EUR)" in seen[2] and "Not sent" in seen[2]
    replies = await db_session.scalars(
        text("SELECT text FROM work_messages WHERE session_id = :s AND role = 'agent'"),
        {"s": sid},
    )
    assert list(replies) == ["Lyon: 900. Porto: 1,000."]
    done = [(1, "done", "900 EUR"), (2, "done", "1,000 EUR")]
    assert await _todo(client, ada, sid) == done

    # the whole list rides on the events that changed it, and on each step read afterwards
    r = await client.get(f"{BASE}/runs/session/{sid}/events", headers=ada)
    events = [json.loads(x[6:]) for x in r.text.splitlines() if x.startswith("data: ")]
    lists = [e["step"]["todo"] for e in events if "todo" in e["step"]]
    assert [[i["state"] for i in x] for x in lists] == [
        ["doing", "todo"], ["done", "todo"], ["done", "doing"], ["done", "done"],
    ]  # fmt: skip
    shown = (await client.get(f"{BASE}/sessions/{sid}/steps", headers=ada)).json()
    assert [i["state"] for i in shown[0]["todo"]] == ["doing", "todo"]


async def test_an_unfinished_list_never_loses_the_answer(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, monkeypatch
):
    """Sent back once only, and never when too few steps are left to do better."""
    open_item = TodoItem(text="Rent in Porto")
    org, sid = await start(client, ada)
    for _ in range(2):
        fake_llm.queue(FEATURE, listed(answer("Best I have."), open_item))
    assert await run(db_session, fake_llm, org, sid) == 2
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")

    monkeypatch.setattr(get_settings(), "session_max_steps", 2)
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, listed(answer("Best I have."), open_item))
    assert await run(db_session, fake_llm, org, sid) == 1
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")
    assert "you have 1 more step" in fake_llm.calls[-1].parts[-1].text
    assert await _todo(client, ada, sid) == [(1, "todo", "")]  # shown as not done


# --- agents that share a work -------------------------------------------------------------------


async def work_off(db: AsyncSession, llm, org: UUID) -> int:
    """Run every queued step of the org like the workers would, the oldest first."""
    ran = 0
    queued = text(
        "SELECT session_id FROM session_steps WHERE org_id = :o AND state = 'queued' ORDER BY id"
    )
    while sids := list(await db.scalars(queued, {"o": org})):
        for sid in sids:
            await loop.step(db, llm, org_id=org, session_id=sid)
            ran += 1
    return ran


def split(*tasks: str) -> Next:
    plan = pick("split_work", **{f"part_{i}": t for i, t in enumerate(tasks, 1)})
    return listed(plan, *(TodoItem(text=t, state="doing") for t in tasks))


async def parts(db: AsyncSession, sid: UUID) -> list[tuple]:
    rows = await db.execute(
        text(
            "SELECT id, status, reason, part, step_limit, ai_uses FROM sessions"
            " WHERE parent_id = :s ORDER BY id"
        ),
        {"s": sid},
    )
    return [tuple(r) for r in rows]


@pytest.fixture
def once(monkeypatch: pytest.MonkeyPatch) -> None:
    """Answers go out at once: these tests are about agents, not the second look (``draft``)."""
    monkeypatch.setattr(draft, "SOURCES", 99)


async def test_agents_share_a_work_each_with_its_own_context_and_the_session_writes_one_answer(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, once, bob
):
    org, sid = await start(client, ada, "Compare the rent in Lyon and in Porto")
    found = "https://search.example.test/" + "r" * 200
    for plan in (
        split("Rent in Lyon", "Rent in Porto"),
        pick("web_search", query="rent lyon"),  # the first agent
        pick("echo_test", q="porto"),  # the second one, at the same time
        answer(
            "900 EUR ([s](https://sources.example/1), [x](https://made.example.test/up))"
        ),
        answer("1,000 EUR"),
        listed(
            answer("Lyon is cheaper ([s](https://sources.example/1))."),
            TodoItem(n=1, state="done", note="900"),
            TodoItem(n=2, state="done", note="1,000"),
        ),
    ):
        fake_llm.queue(FEATURE, plan)
    fake_llm.queue_ground(GroundedAnswer("900 EUR", [Source("s", found)], []))

    assert await work_off(db_session, fake_llm, org) == 6
    session, steps = await state(db_session, sid)
    assert session == ("done", "ok", None, 7)  # 6 steps and a search, whoever made them
    assert [s[:3] for s in steps] == [(1, "ok", "split_work"), (2, "ok", None)]
    # each agent saw its own part, and nothing of the other's work
    seen = [" ".join(p.text for p in c.parts) for c in fake_llm.calls]
    systems = [c.system for c in fake_llm.calls]
    assert "split_work" in seen[0] and "You do one part" not in systems[0]
    for n, (mine, other) in {1: ("Lyon", "Porto"), 3: ("Lyon", "porto")}.items():
        assert f'<data name="your part">\nRent in {mine}' in seen[n]
        assert "You do one part" in systems[n]
        assert "split_work:" not in seen[n] and '<data name="todo">' not in seen[n]
        assert f"echo {other}" not in seen[n] and "Rent in Porto" not in seen[n]
    # the session read both reports; the link nobody found is gone, the real one is short
    assert "part_1" in seen[5] and "1,000 EUR" in seen[5]
    assert "https://sources.example/1" in seen[5] and "made.example.test" not in seen[5]
    work = (await client.get(f"{BASE}/works", headers=ada)).json()["items"][0]["id"]
    detail = (await client.get(f"{BASE}/works/{work}", headers=ada)).json()
    assert detail["messages"][-1]["text"] == f"Lyon is cheaper ([s]({found}))."
    assert len(detail["messages"]) == 2  # the reports are not messages
    assert [s["id"] for s in detail["sessions"]] == [
        str(sid)
    ]  # nor sessions of their own
    assert await _told(db_session, "run_done") == ["Paper: done."]

    # watched live on the session's own stream, then kept with its step
    r = await client.get(f"{BASE}/runs/session/{sid}/events", headers=ada)
    events = [json.loads(x[6:]) for x in r.text.splitlines() if x.startswith("data: ")]
    shown = [e["step"]["agents"] for e in events if "agents" in e["step"]]
    assert [a["title"] for a in shown[0]] == ["Rent in Lyon", "Rent in Porto"]
    assert ("web_search", "running") in {(a["tool_id"], a["state"]) for a in shown[1]}
    assert [a["state"] for a in shown[-1]] == ["done", "done"]
    read = (await client.get(f"{BASE}/sessions/{sid}/steps", headers=ada)).json()
    first = read[0]["agents"][0]
    assert (first["title"], first["state"], first["steps"]) == (
        "Rent in Lyon",
        "done",
        2,
    )
    url = f"{BASE}/sessions/{first['id']}/steps"
    assert (await client.get(url, headers=ada)).json()[0]["tool_id"] == "web_search"
    assert (await client.get(url, headers=bob)).status_code == 404


async def test_an_agent_only_reads_never_waits_and_its_failure_does_not_stop_the_others(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, once, monkeypatch
):
    org, sid = await start(client, ada)
    leak = "https://example.test/a?q=secret"
    for plan in (
        split("One", "Two"),
        pick("send_test", to="x@example.test"),  # one: not a tool it has
        pick("echo_test", q="x"),  # two: the same call again and again
        pick("read_page", url=leak),  # one: would wait for the person, it goes on without
        pick("echo_test", q="x"),
        answer("Report one."),
        pick("echo_test", q="x"),
        Last(answer="Report two, as far as it got."),  # it went round in circles
        listed(answer("One only."), TodoItem(n=1, state="done"), TodoItem(n=2, state="done")),
    ):  # fmt: skip
        fake_llm.queue(FEATURE, plan)
    await work_off(db_session, fake_llm, org)

    assert sent == []
    one, two = await parts(db_session, sid)
    assert one[1:3] == ("done", "ok") and two[1:3] == ("done", "ok")
    states = [s[1:] for s in (await state(db_session, one[0]))[1]]
    assert states[0] == ("failed", "send_test", "not_configured")
    assert states[1] == ("failed", "read_page", "needs_review")
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")
    said = " ".join(p.text for p in fake_llm.calls[-1].parts)
    assert "Report one." in said and "as far as it got" in said
    assert (
        await _told(db_session, "run_failed") == []
    )  # the person hears of the work only


async def test_agents_share_what_is_left_of_the_budget(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, once, monkeypatch
):
    settings = get_settings()
    monkeypatch.setattr(settings, "session_max_ai_uses", 12)  # 11 left: 4 each, 3 kept
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, split("One", "Two", "Three"))
    assert await run(db_session, fake_llm, org, sid) == 1
    assert [(p[3], p[4]) for p in await parts(db_session, sid)] == [
        ("One", 4),
        ("Two", 4),
    ]
    for i in range(6):
        fake_llm.queue(FEATURE, pick("echo_test", q=str(i)))
    for n in "12":  # the last step of each has no tools: it reports what it found
        fake_llm.queue(FEATURE, Last(answer=f"Partial {n}."))
    skipped = [TodoItem(n=n, state="skipped") for n in (1, 2, 3)]
    fake_llm.queue(FEATURE, listed(answer("Best I have."), *skipped))
    await work_off(db_session, fake_llm, org)
    assert {p[1:3] for p in await parts(db_session, sid)} == {("done", "ok")}
    session, steps = await state(db_session, sid)
    assert session[3] == 10 and steps[0] == (1, "ok", "split_work", "ok")
    assert "Partial 2." in " ".join(p.text for p in fake_llm.calls[-1].parts)
    assert "split_work:" not in " ".join(p.text for p in fake_llm.calls[-1].parts)

    # too little left for two agents: the tool is not offered, and refused if picked anyway
    monkeypatch.setattr(settings, "session_max_ai_uses", 11)
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, split("One", "Two"))
    fake_llm.queue(FEATURE, listed(answer("Alone."), *skipped[:2]))
    await run(db_session, fake_llm, org, sid)
    first = " ".join(p.text for p in fake_llm.calls[-2].parts)
    assert "split_work:" not in first
    assert (await state(db_session, sid))[1][0][1:] == (
        "failed",
        "split_work",
        "cap_reached",
    )


async def test_a_session_goes_on_when_an_agents_worker_dies(
    client, db_session, fake_llm: FakeLLMGateway, task_app, sent, ada, once
):
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, split("One", "Two"))
    await run(db_session, fake_llm, org, sid)
    # a second delivery of the step that split the work changes nothing
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid) is False
    assert (await state(db_session, sid))[1] == [(1, "acting", "split_work", None)]
    one, two = await parts(db_session, sid)
    fake_llm.queue(FEATURE, answer("Report two."))
    await loop.step(db_session, fake_llm, org_id=org, session_id=two[0])
    assert (await state(db_session, sid))[0][0] == "running"
    await review.fail(db_session, org_id=org, session_id=one[0], code="session_failed")
    fake_llm.queue(FEATURE, answer("Half."))
    fake_llm.queue(FEATURE, answer("Half."))  # its list has open items: asked once more
    await run(db_session, fake_llm, org, sid)
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")


@pytest.fixture
def searches(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """``web_search`` with a synthetic answer; what was asked."""
    asked: list[str] = []

    async def search(call: registry.Call) -> dict[str, str]:
        asked.append(call.get("query"))
        return {
            "text": "Revenue was 828.3 bn [1].",
            "sources": "Report: https://acme.example.test/report",
        }

    monkeypatch.setitem(registry._HANDLERS, "web_search", search)
    return asked


async def _replies(db_session, sid: UUID) -> list[str]:
    rows = await db_session.scalars(
        text("SELECT text FROM work_messages WHERE session_id = :s AND role = 'agent'"),
        {"s": sid},
    )
    return list(rows)


async def test_a_researched_answer_is_looked_at_again_once_before_it_is_sent(
    client, db_session, fake_llm: FakeLLMGateway, task_app, searches, ada
):
    org, sid = await start(client, ada, "Why did Acme fall? The market can't be bad.")
    made_up = "https://made-up.example.test/x"
    for q in ("price", "debt", "peers"):
        fake_llm.queue(FEATURE, pick("web_search", query=q))
    fake_llm.queue(
        FEATURE, answer(f"Revenue 828.3 bn, cash 25.97 bn ([x]({made_up})).")
    )
    fake_llm.queue(FEATURE, pick("web_search", query="cash"))
    fake_llm.queue(FEATURE, answer(f"Revenue was 828.3 bn. [x]({made_up})"))

    assert await run(db_session, fake_llm, org, sid) == 6
    session, steps = await state(db_session, sid)
    assert session[:2] == ("done", "ok") and searches[-1] == "cash"
    assert steps[3] == (4, "ok", "check_answer", "ok")
    told = " ".join(p.text for p in fake_llm.calls[-2].parts)
    assert "In no step result: 25.97." in told and "Revenue 828.3 bn, cash" in told
    # a link that was only in the draft is still made up
    assert await _replies(db_session, sid) == ["Revenue was 828.3 bn. x"]


async def test_a_draft_is_sent_when_the_session_cannot_go_on(
    client, db_session, fake_llm: FakeLLMGateway, task_app, searches, ada, monkeypatch
):
    org, sid = await start(client, ada)
    for q in ("price", "debt", "peers"):
        fake_llm.queue(FEATURE, pick("web_search", query=q))
    fake_llm.queue(FEATURE, answer("Revenue was 828.3 bn."))
    generate = fake_llm.generate

    async def down_after_the_draft(**kw):
        if len(fake_llm.calls) == 4:
            raise UpstreamUnavailable("down", code="ai_unavailable")
        return await generate(**kw)

    monkeypatch.setattr(fake_llm, "generate", down_after_the_draft)
    await run(db_session, fake_llm, org, sid)
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")
    assert await _replies(db_session, sid) == ["Revenue was 828.3 bn."]
