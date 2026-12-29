"""The harness of a session (ADR 0095): several reads at once, stop and go on, a message while it
works, an overloaded provider, a dead worker, notes and digest, agents that share a step. The basic loop is in
``test_work_sessions.py``."""

from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import UTC, datetime
from uuid import UUID

import pytest
from sqlalchemy import text

from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, Source
from recruitai.ai.prompts.session import FEATURE
from recruitai.core import tools as registry
from recruitai.core.errors import UpstreamUnavailable
from recruitai.modules.privacy import service as privacy
from recruitai.modules.work import context, draft, loop
from recruitai.modules.work.loop import Next, Pick
from tests.integration.test_work_sessions import (
    BASE,
    ECHO,
    SEND,
    _block_of,
    answer,
    parts,
    pick,
    run,
    split,
    start,
    state,
    work_off,
)


@pytest.fixture(autouse=True)
def test_tools(monkeypatch: pytest.MonkeyPatch, task_app) -> None:
    async def echo(call: registry.Call) -> dict[str, str]:
        if call.get("q") == "broken":
            raise RuntimeError("secret detail")
        return {"text": f"echo {call.get('q')}"}

    for tool in (ECHO, SEND):
        monkeypatch.setitem(registry._TOOLS, tool.id, tool)
        monkeypatch.setitem(registry._HANDLERS, tool.id, echo)


def also(first: Next, *others: Next) -> Next:
    first.also = [Pick(tool=o.tool, inputs=o.inputs) for o in others]
    return first


async def jobs(db, sid: UUID) -> int:
    count = "SELECT count(*) FROM procrastinate_jobs WHERE args->>'session_id' = :s"
    return await db.scalar(text(count), {"s": str(sid)})


async def said(db, sid: UUID) -> list[str]:
    q = "SELECT text FROM work_messages WHERE session_id = :s AND role = 'agent'"
    return list(await db.scalars(text(q), {"s": sid}))


async def test_reads_asked_together_run_at_once_and_none_of_them_can_act(
    client, db_session, fake_llm: FakeLLMGateway, ada
):
    org, sid = await start(client, ada)
    fake_llm.queue(
        FEATURE,
        also(
            pick("echo_test", q="one"), pick("echo_test", q="broken"),
            pick("send_test", to="x@example.test"), pick("no_such_tool"),
        ),
    )  # fmt: skip
    fake_llm.queue(FEATURE, answer("Done."))
    opened = []

    @asynccontextmanager
    async def lane():
        opened.append(1)
        yield db_session, fake_llm

    # one connection in the tests: the lanes share it, so they are entered one after the other
    ran = await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert ran
    session, steps = await state(db_session, sid)
    assert steps[:4] == [
        (1, "ok", "echo_test", "ok"),
        (2, "failed", "echo_test", "tool_failed"),
        (3, "failed", "send_test", "ask_alone"),
        (4, "failed", "no_such_tool", "not_configured"),
    ]
    assert steps[4][:2] == (5, "queued") and session[0] == "running"
    assert await run(db_session, fake_llm, org, sid) == 1
    shown = _block_of(fake_llm.calls[-1], "steps so far")
    assert "echo one" in shown and "ask_alone" in shown and "secret" not in shown

    # with a lane, each read has its own database session
    org, sid = await start(client, ada)
    fake_llm.queue(FEATURE, also(pick("echo_test", q="a"), pick("echo_test", q="a")))
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid, lane=lane)
    assert opened == [1]  # the same call twice runs once
    assert [s[1] for s in (await state(db_session, sid))[1]] == ["ok", "queued"]


async def test_the_person_stops_the_agent_and_lets_it_go_on(
    client, db_session, fake_llm: FakeLLMGateway, ada, bob
):
    org, sid = await start(client, ada)
    url = f"{BASE}/sessions/{sid}"
    fake_llm.queue(FEATURE, pick("echo_test", q="one"))
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    for action in ("stop", "resume"):
        assert (await client.post(f"{url}/{action}", headers=bob)).status_code == 404
    early = await client.post(f"{url}/resume", headers=ada)
    assert (early.status_code, early.json()["code"]) == (409, "session_not_resumable")

    stopped = await client.post(f"{url}/stop", headers=ada)
    assert stopped.status_code == 202 and stopped.json()["status"] == "failed"
    again = await client.post(f"{url}/stop", headers=ada)
    assert (again.status_code, again.json()["code"]) == (409, "session_not_running")
    assert not await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    work_id = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    work = (await client.get(f"{BASE}/works/{work_id}", headers=ada)).json()
    assert (
        work["sessions"][0]["can_resume"] and work["sessions"][0]["reason"] == "stopped"
    )

    resumed = await client.post(f"{url}/resume", headers=ada)
    assert resumed.status_code == 202 and resumed.json()["status"] == "running"
    ended = "SELECT count(*) FROM run_events WHERE run_id = :s AND type = 'error'"
    assert await db_session.scalar(text(ended), {"s": sid}) == 0  # a watcher goes on
    fake_llm.queue(FEATURE, answer("Finished."))
    await run(db_session, fake_llm, org, sid)
    assert "echo one" in _block_of(fake_llm.calls[-1], "steps so far")
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")


async def test_what_ends_after_a_stop_changes_nothing_even_once_it_went_on(
    client, db_session, fake_llm: FakeLLMGateway, ada, monkeypatch
):
    org, sid = await start(client, ada)
    url = f"{BASE}/sessions/{sid}"

    async def slow(call: registry.Call) -> dict[str, str]:
        for action in ("stop", "resume"):  # while the tool runs
            assert (
                await client.post(f"{url}/{action}", headers=ada)
            ).status_code == 202
        return {"text": "late"}

    monkeypatch.setitem(registry._HANDLERS, "echo_test", slow)
    fake_llm.queue(FEATURE, pick("echo_test", q="one"))
    assert not await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    session, steps = await state(db_session, sid)
    assert session[0] == "running"
    assert steps == [(1, "failed", "echo_test", "stopped"), (2, "queued", None, None)]

    # a write cut in the middle may have happened: the person looks before it is made again
    write = replace(ECHO, id="write_test", effect="write")
    monkeypatch.setitem(registry._TOOLS, write.id, write)
    monkeypatch.setitem(registry._HANDLERS, write.id, slow)
    for _ in range(2):
        fake_llm.queue(FEATURE, pick("write_test", q="one"))
    await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert (await state(db_session, sid))[0][:2] == ("waiting", "needs_review")


async def test_a_message_sent_while_the_answer_is_written_is_read_first(
    client, db_session, fake_llm: FakeLLMGateway, ada, monkeypatch
):
    org, sid = await start(client, ada)
    work_id = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    real, sent = loop.generate_retrying_invalid, []

    async def meanwhile(*args, **kwargs):
        got = await real(*args, **kwargs)
        if not sent:
            sent.append(1)
            url = f"{BASE}/works/{work_id}/messages"
            r = await client.post(url, headers=ada, json={"message": "In French"})
            assert r.json()["task_id"] is None
        return got

    monkeypatch.setattr(loop, "generate_retrying_invalid", meanwhile)
    fake_llm.queue(FEATURE, answer("Hello."))
    fake_llm.queue(FEATURE, answer("Bonjour."))
    assert await run(db_session, fake_llm, org, sid) == 2
    _, steps = await state(db_session, sid)
    assert [s[1:] for s in steps] == [
        ("failed", None, "new_message"), ("ok", None, "ok"),
    ]  # fmt: skip
    last = fake_llm.calls[-1]
    assert "In French" in _block_of(last, "messages")
    assert "Hello." in _block_of(last, "steps so far")  # its draft is not lost
    assert await said(db_session, sid) == ["Bonjour."]


async def test_a_busy_provider_is_waited_for_twice_then_the_session_can_go_on_later(
    client, db_session, fake_llm: FakeLLMGateway, ada, monkeypatch
):
    org, sid = await start(client, ada)

    class Busy(UpstreamUnavailable):
        code = loop.BUSY

    async def busy(*_, **__):
        raise Busy()

    monkeypatch.setattr(loop, "generate_retrying_invalid", busy)
    before = await jobs(db_session, sid)
    for n in (1, 2):
        assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
        assert (await state(db_session, sid))[1] == [(1, "queued", None, None)]
        assert await jobs(db_session, sid) == before + n
    later = "SELECT max(scheduled_at) FROM procrastinate_jobs WHERE args->>'session_id' = :s"
    assert await db_session.scalar(text(later), {"s": str(sid)}) > datetime.now(UTC)
    assert not await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert (await state(db_session, sid))[0][:2] == ("failed", loop.BUSY)
    resumed = await client.post(f"{BASE}/sessions/{sid}/resume", headers=ada)
    assert resumed.status_code == 202


async def test_a_session_whose_job_died_gets_it_back_once(
    client, db_session, fake_llm: FakeLLMGateway, ada
):
    org, sid = await start(client, ada)
    now = datetime.now(UTC)
    before = await jobs(db_session, sid)
    await privacy.fail_stale_sessions(db_session, now=now)
    assert await jobs(db_session, sid) == before  # its job is there: only waiting
    await db_session.execute(
        text(
            "UPDATE procrastinate_jobs SET status = 'failed' WHERE args->>'session_id' = :s"
        ),
        {"s": str(sid)},
    )
    # killed after the answer was stored: it is delivered, not paid for again
    await db_session.execute(
        text(
            "UPDATE session_steps SET state = 'planned',"
            ' plan = \'{"done": true, "answer": "Kept."}\' WHERE session_id = :s'
        ),
        {"s": sid},
    )
    await db_session.commit()
    for _ in range(2):
        await privacy.fail_stale_sessions(db_session, now=now)
    assert await jobs(db_session, sid) == before + 1
    await run(db_session, fake_llm, org, sid)
    assert await said(db_session, sid) == ["Kept."] and fake_llm.calls == []


async def test_notes_and_one_digest_carry_a_long_work(
    client, db_session, fake_llm: FakeLLMGateway, ada, monkeypatch
):
    condensed: list[str] = []

    async def fit(_llm, whole: str, *, budget: int, purpose: str) -> str:
        if len(whole) <= budget:
            return whole
        condensed.append(whole)
        return f"DIGEST {len(condensed)}"

    monkeypatch.setattr(loop, "fit", fit)
    monkeypatch.setattr(loop, "DIGEST_CHARS", 10)
    monkeypatch.setattr(context, "WINDOW_CHARS", 700)
    org, sid = await start(client, ada)
    for n in range(8):
        step = pick("echo_test", q=f"{n} " + "w" * 60)
        step.notes = "Settled: 12%, see https://made.example.test/x" if n == 0 else ""
        fake_llm.queue(FEATURE, step)
    fake_llm.queue(FEATURE, answer("Done."))
    await run(db_session, fake_llm, org, sid)
    assert 1 <= len(condensed) < 5  # now and then, not at every step
    assert all(c.startswith("DIGEST") for c in condensed[1:])  # extended, not remade
    last = fake_llm.calls[-1]
    assert f"DIGEST {len(condensed)}" in _block_of(last, "earlier steps (condensed)")
    notes = _block_of(last, "my notes")
    assert "Settled: 12%" in notes and "made.example.test/x" not in notes

    # the work's next session starts from them
    work_id = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    more = await client.post(
        f"{BASE}/works/{work_id}/messages", headers=ada, json={"message": "Go on"}
    )
    fake_llm.queue(FEATURE, answer("More."))
    await run(db_session, fake_llm, org, UUID(more.json()["session_id"]))
    assert "Settled: 12%" in _block_of(fake_llm.calls[-1], "my notes")


async def test_an_answer_from_the_web_without_a_link_is_sent_back_once(
    client, db_session, fake_llm: FakeLLMGateway, ada
):
    org, sid = await start(client, ada)
    page = "https://rates.example.test/a"
    fake_llm.queue(FEATURE, pick("web_search", query="the rate"))
    fake_llm.queue_ground(GroundedAnswer("12 percent", [Source("Rates", page)], []))
    fake_llm.queue(FEATURE, answer("12 percent."))
    fake_llm.queue(FEATURE, answer("Still 12 percent."))
    assert await run(db_session, fake_llm, org, sid) == 3
    assert [s[3] for s in (await state(db_session, sid))[1]] == [
        "ok",
        "no_sources",
        "ok",
    ]
    assert await said(db_session, sid) == ["Still 12 percent."]


async def test_a_stop_ends_the_agents_that_share_the_step_and_the_session_can_go_on(
    client, db_session, fake_llm: FakeLLMGateway, ada
):
    org, sid = await start(client, ada, "Compare, see https://mine.test/p")
    url = f"{BASE}/sessions/{sid}"
    made_up = "https://made.example.test/x"
    fake_llm.queue(
        FEATURE, split(f"One, start at {made_up}", "Two, start at https://mine.test/p")
    )
    fake_llm.queue(FEATURE, pick("echo_test", q="one"))
    assert await run(db_session, fake_llm, org, sid) == 1
    one, two = await parts(db_session, sid)
    # an address nobody gave does not reach an agent: its report would bring it back as found
    assert made_up not in one[3] and "https://mine.test/p" in two[3]
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=one[0])

    # an agent is not stopped or taken up on its own
    for action in ("stop", "resume"):
        alone = await client.post(f"{BASE}/sessions/{one[0]}/{action}", headers=ada)
        assert alone.status_code == 409
    assert (await client.post(f"{url}/stop", headers=ada)).status_code == 202
    assert {p[1:3] for p in await parts(db_session, sid)} == {("failed", "stopped")}
    # what they used is counted, once
    assert (await state(db_session, sid))[0] == ("failed", "stopped", None, 2)
    asked = len(fake_llm.calls)
    for part in (one, two):  # their jobs still in the queue do nothing
        assert not await loop.step(db_session, fake_llm, org_id=org, session_id=part[0])
    assert len(fake_llm.calls) == asked
    assert (await state(db_session, sid))[0][0] == "failed"

    assert (await client.post(f"{url}/resume", headers=ada)).status_code == 202
    for _ in range(2):  # its list still has open items: asked once more
        fake_llm.queue(FEATURE, answer("What I have."))
    assert await work_off(db_session, fake_llm, org) == 2
    assert (await state(db_session, sid))[0][:2] == ("done", "ok")
    assert await said(db_session, sid) == ["What I have."]


async def test_a_kept_draft_is_not_sent_once_the_person_wrote_or_stopped(
    client, db_session, fake_llm: FakeLLMGateway, ada, monkeypatch
):
    """Sent when the session cannot go on (``test_work_sessions``), but not in place of an answer to
    what the person wrote since, nor after they pressed Stop: Continue is there for both."""
    monkeypatch.setattr(draft, "due", lambda steps: len(steps) == 1)
    generate = fake_llm.generate

    async def down(**kw):
        raise UpstreamUnavailable("down", code="ai_quota_exceeded")

    for wrote in (True, False):
        monkeypatch.setattr(fake_llm, "generate", generate)
        org, sid = await start(client, ada)
        work_id = await db_session.scalar(
            text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
        )
        fake_llm.queue(FEATURE, answer("My draft."))
        assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
        assert (await state(db_session, sid))[1][0][1:] == ("ok", "check_answer", "ok")
        if wrote:
            url = f"{BASE}/works/{work_id}/messages"
            await client.post(url, headers=ada, json={"message": "And Porto?"})
            monkeypatch.setattr(fake_llm, "generate", down)
            assert not await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
        else:
            await client.post(f"{BASE}/sessions/{sid}/stop", headers=ada)
        assert (await state(db_session, sid))[0][0] == "failed"
        assert await said(db_session, sid) == []
        work = (await client.get(f"{BASE}/works/{work_id}", headers=ada)).json()
        assert work["sessions"][0]["can_resume"]
