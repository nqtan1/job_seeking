"""Chatting with the Assistant from Telegram (ADR 0090): a message is stored once and answered in the
Assistant conversation; a button acts only on the linked person's own cards and reviews."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text

from recruitai.ai.gateway import FakeLLMGateway, TextDelta
from recruitai.ai.prompts.coach import PROMPT_VERSION
from recruitai.config import get_settings
from recruitai.core.telegram import FakeTelegram, Update
from recruitai.modules.agents.connections import updates
from recruitai.modules.agents.connections.models import Connection, TelegramUpdate
from recruitai.modules.agents.connections.router import bot
from recruitai.modules.coach import inbox, repository, telegram_chat
from recruitai.modules.coach.models import Conversation, Message
from recruitai.modules.privacy import service as privacy
from tests.integration.test_flow_review import node_of, parked, review_flow
from tests.integration.test_flows import BASE

CHAT = 4242


def chief(**more: object):
    on = {"chief_enabled": True, "helpers_enabled": True, "coach_job_focus": True}
    return get_settings().model_copy(update=on | more)


class Person:
    def __init__(self, db, org: UUID, user: UUID, chat_id: int) -> None:
        self.db, self.org, self.user, self.chat_id = db, org, user, chat_id
        self.tg = FakeTelegram()
        self.llm = FakeLLMGateway()
        self._next = 0

    async def writes(self, words: str, **more) -> None:
        self._next += 1
        update = Update(self.chat_id * 1000 + self._next, self.chat_id, words, **more)
        await updates.receive(self.db, self.tg, update)

    async def presses(self, data: str, message_id: int = 1) -> None:
        await self.writes(data, kind="button", message_id=message_id, callback_id="cb")

    async def jobs(self) -> list[dict]:
        rows = await self.db.execute(
            text(
                "SELECT args, lock FROM procrastinate_jobs WHERE task_name ="
                " 'coach:telegram_turn' AND args->>'org_id' = :o ORDER BY id"
            ),
            {"o": str(self.org)},
        )
        return [{**r.args, "lock": r.lock} for r in rows]

    async def work(self, settings=None) -> None:
        """Every queued job, in order (a done one finds its row taken)."""
        for job in await self.jobs():
            await telegram_chat.handle(
                self.db, self.tg, settings or chief(), self.llm,
                org_id=self.org, user_id=self.user, row_id=UUID(job["row_id"]),
            )  # fmt: skip

    async def said(self) -> list[tuple[str, str]]:
        rows = await self.db.scalars(
            select(Message).where(Message.org_id == self.org).order_by(Message.created_at)
        )  # fmt: skip
        return [(m.role, m.content) for m in rows]

    @property
    def sent(self) -> list[str]:
        return [t for _, t in self.tg.sent]


async def linked(client, db, who, chat_id: int = CHAT, **prefs: object) -> Person:
    me = (await client.get(f"{BASE}/me", headers=who)).json()
    org, user = UUID(me["active_org_id"]), UUID(me["user"]["id"])
    db.add(Connection(org_id=org, user_id=user, provider="telegram", status="active", chat_id=chat_id, **prefs))  # fmt: skip
    await db.commit()
    return Person(db, org, user, chat_id)


async def test_a_message_is_answered_once_in_the_assistant_conversation(
    client, db_session, task_app, ada
):
    person = await linked(client, db_session, ada)
    # as deployed: the tests' superuser skips row-level security
    for sql in (
        "CREATE ROLE rls_telegram_test NOSUPERUSER",
        "GRANT USAGE ON SCHEMA public TO rls_telegram_test",
        "GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_telegram_test",
        "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO rls_telegram_test",
        "SET LOCAL ROLE rls_telegram_test",
    ):
        await db_session.execute(text(sql))
    person.tg.inbox = [Update(9, CHAT, "What now?"), Update(10, 999, "SECRET-STRANGER")]

    # the poller dies before it confirms: the same updates come back and change nothing
    assert await updates.take(db_session, person.tg, None) == 11
    assert await updates.take(db_session, person.tg, None) == 11
    [job] = await person.jobs()
    assert job["lock"] == f"telegram:{person.user}" and "What now?" not in str(job)
    assert len((await db_session.scalars(select(TelegramUpdate))).all()) == 1
    assert await updates.take(db_session, person.tg, 11) == 11 and not person.tg.inbox

    person.llm.queue_turn(PROMPT_VERSION, [TextDelta("**Rest** today.")])
    await person.work()
    await person.work()  # a duplicate job pays no second model call
    assert await person.said() == [("user", "What now?"), ("assistant", "**Rest** today.")]  # fmt: skip
    assert person.sent == ["Rest today."] and person.tg.typed
    assert len(person.llm.converse_calls) == 1
    row = (await db_session.scalars(select(TelegramUpdate))).one()
    await db_session.refresh(row)
    assert row.body is None and row.handled_at is not None

    exported = await updates.export_data(db_session, org_id=person.org)
    assert [sorted(r)[:2] for r in exported["telegram_updates"]] == [["created_at", "handled_at"]]  # fmt: skip
    assert "body" not in exported["telegram_updates"][0]
    await db_session.execute(text("RESET ROLE"))
    later = datetime.now(UTC) + timedelta(days=3)
    assert await updates.sweep(db_session, cutoff=later - privacy.TELEGRAM_UPDATES_KEPT) == 1  # fmt: skip


async def test_a_password_never_waits_in_the_table(client, db_session, task_app, ada):
    person = await linked(client, db_session, ada)
    await person.writes("My password is hunter2!")
    row = (await db_session.scalars(select(TelegramUpdate))).one()
    assert row.body == "My password is [PASSWORD]"  # ADR 0092


async def test_the_bot_answers_commands_and_what_it_will_not_queue(
    client, db_session, task_app, ada
):
    person = await linked(client, db_session, ada)
    for words in ("/help", "/start", "", "x" * 4001, "/reports maybe", "/reports none"):
        await person.writes(words)
    assert "/reports" in person.sent[0] and person.sent[0] == person.sent[1]
    assert person.sent[2] == "I can only read text for now."
    assert "too long" in person.sent[3] and "/reports all" in person.sent[4]
    row = (await db_session.scalars(select(Connection))).one()
    assert row.reports == "none" and await person.jobs() == []

    row.chat_enabled = False
    await db_session.commit()
    await person.writes("hello")
    assert "switched off" in person.sent[-1] and await person.jobs() == []
    assert (await db_session.scalars(select(TelegramUpdate))).all() == []
    await person.writes("/stop")
    assert person.sent[-1] == "Disconnected."
    await person.writes("still there?")  # unlinked: dropped, no reply
    assert person.sent[-1] == "Disconnected." and await person.jobs() == []


async def test_what_cannot_be_read_is_confirmed_and_stops_nobody(
    client, db_session, ada, monkeypatch
):
    p = await linked(client, db_session, ada)
    p.tg.inbox = [
        Update(1, 0, "", "other"),
        Update(2, CHAT, "breaks"),
        Update(3, CHAT, "Hello"),
    ]
    real = updates._answer_or_queue

    async def answer(db, row, u, words, language):
        if u.text == "breaks":
            raise ValueError(u.text)
        return await real(db, row, u, words, language)

    monkeypatch.setattr(updates, "_answer_or_queue", answer)
    assert await updates.take(db_session, p.tg, None) == 4
    assert len(await p.jobs()) == 1


async def test_twenty_messages_a_minute_then_one_warning(
    client, db_session, task_app, ada
):
    person = await linked(client, db_session, ada)
    for n in range(20):
        await person.writes(f"m{n}")
    assert len(await person.jobs()) == 20 and person.sent == []
    await person.writes("one more")
    await person.writes("and again")
    assert len(await person.jobs()) == 20
    assert len(person.sent) == 1 and "Too many" in person.sent[0]


async def test_a_blocked_person_a_busy_chat_and_a_failing_model(
    client, db_session, task_app, ada, monkeypatch: pytest.MonkeyPatch
):
    person = await linked(client, db_session, ada)
    await person.writes("one")
    await db_session.execute(text("UPDATE users SET blocked_at = now() WHERE id = :u"), {"u": person.user})  # fmt: skip
    await person.work()
    assert person.sent == [] and await person.said() == []
    await db_session.execute(text("UPDATE users SET blocked_at = NULL, last_active_at = NULL WHERE id = :u"), {"u": person.user})  # fmt: skip

    # the web holds the conversation: wait, then give up with a plain sentence
    chat = await inbox.assistant_conversation(db_session, org_id=person.org)
    held = chat.id  # a refused turn rolls back: the row object expires
    chat.busy_until = datetime.now(UTC) + timedelta(seconds=0.3)
    await db_session.commit()
    monkeypatch.setattr(telegram_chat, "BUSY_WAIT_S", 0.1)
    person.llm.queue_turn(PROMPT_VERSION, [TextDelta("Now.")])
    await person.writes("two")
    await person.work()
    assert person.sent == ["Now."]
    active = await db_session.scalar(text("SELECT last_active_at FROM users WHERE id = :u"), {"u": person.user})  # fmt: skip
    assert active is not None
    await db_session.execute(
        text("UPDATE conversations SET busy_until = now() + interval '1 hour' WHERE id = :i"),
        {"i": held},
    )  # fmt: skip
    monkeypatch.setattr(telegram_chat, "BUSY_MAX_S", 0.0)
    await person.writes("three")
    await person.work()
    assert "still answering" in person.sent[-1]

    await db_session.execute(text("UPDATE conversations SET busy_until = NULL WHERE id = :i"), {"i": held})  # fmt: skip
    await person.writes("four")  # nothing queued on the fake model: it fails
    with pytest.raises(AssertionError):
        await person.work()
    assert person.sent[-1].startswith("I could not answer")


async def test_a_button_acts_once_and_only_on_ones_own_card(
    client, db_session, task_app, ada, bob
):
    mine = await linked(client, db_session, ada)
    theirs = await linked(client, db_session, bob, chat_id=CHAT + 1)
    chat = await inbox.assistant_conversation(db_session, org_id=mine.org)
    of = {"org_id": mine.org, "conversation_id": chat.id}
    add = {"job_id": None, "untrusted": False}
    fact = await repository.add_action(db_session, **of, **add, tool="remember", args={"text": "I like tea"}, summary="Remember: I like tea")  # fmt: skip
    gone = await repository.add_action(db_session, **of, **add, tool="calendar_delete_event", args={}, summary="Delete it")  # fmt: skip
    await db_session.commit()
    fact_id, gone_id = fact.id, gone.id

    await theirs.presses(f"a:{fact_id.hex}:y")
    await theirs.work()
    assert theirs.tg.edits == [(CHAT + 1, 1, "This is no longer there.")]
    assert theirs.tg.answered == ["cb"]

    await mine.presses(f"a:{fact_id.hex}:y", message_id=7)
    await mine.presses(f"a:{fact_id.hex}:y", message_id=7)  # a double tap
    await mine.presses(f"a:{gone_id.hex}:y")  # web only, whatever the button says
    await mine.presses("a:not-an-id:y")
    await mine.work()
    assert [e[2] for e in mine.tg.edits[:2]] == [
        "Remember: I like tea\nDone.",
        "Remember: I like tea\nAlready answered.",
    ]
    assert "Confirm this one in the app" in mine.tg.edits[2][2]
    assert len(mine.tg.edits) == 3
    states = dict((await db_session.execute(text("SELECT tool, status FROM coach_actions WHERE org_id = :o"), {"o": mine.org})).all())  # fmt: skip
    assert states == {"remember": "done", "calendar_delete_event": "pending"}


async def test_a_review_is_shown_and_approved_from_telegram(
    client, db_session, task_app, ada, bob
):
    mine = await linked(client, db_session, ada)
    theirs = await linked(client, db_session, bob, chat_id=CHAT + 1)
    flow = await review_flow(client, ada)
    run_id = await parked(client, db_session, ada, flow, mine.org)
    node = UUID(node_of(flow)).hex[:8]
    data = f"r:{UUID(run_id).hex}:{node}"

    args = (await db_session.execute(text("SELECT args FROM procrastinate_jobs WHERE task_name = 'coach:telegram_line' AND args->>'org_id' = :o"), {"o": str(mine.org)})).scalar_one()  # fmt: skip
    line = {"org_id": mine.org, "user_id": mine.user, "message_id": UUID(args["message_id"])}  # fmt: skip
    await inbox.mirror(db_session, mine.tg, "https://app.test", **line, with_buttons=True)  # fmt: skip
    assert [d for _, d in mine.tg.buttons[1][0]] == [f"{data}:s", f"{data}:y", f"{data}:n"]  # fmt: skip

    await theirs.presses(f"{data}:y")
    await theirs.work()
    assert theirs.tg.edits[-1][2] == "This is no longer there."
    stale = f"r:{UUID(run_id).hex}:{uuid4().hex[:8]}:y"  # another step's button
    for press in (stale, f"{data}:s", f"{data}:y", f"{data}:y"):
        await mine.presses(press)
    await mine.work()
    assert mine.sent[-1] == "the private draft"
    assert [e[2] for e in mine.tg.edits] == [
        "Already answered.",
        "Approved. The run goes on.",
        "Already answered.",
    ]
    run = (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()
    assert run["status"] == "queued"


async def test_the_reports_choice_limits_what_is_mirrored(
    client, db_session, task_app, ada
):
    person = await linked(client, db_session, ada)
    chat = await inbox.assistant_conversation(db_session, org_id=person.org)
    lines = {}
    for kind in ("report", "run_failed"):
        message = await repository.add_assistant_message(
            db_session, org_id=person.org, conversation_id=chat.id, content=kind,
            meta={"inbox": {"kind": kind, "link": None}},
        )  # fmt: skip
        lines[kind] = message.id
    await db_session.commit()
    for choice, got in (("all", ["report", "run_failed"]), ("problems", ["run_failed"]), ("none", [])):  # fmt: skip
        row = (await db_session.scalars(select(Connection))).one()
        row.reports = choice
        await db_session.commit()
        person.tg.sent.clear()
        for message_id in lines.values():
            await inbox.mirror(db_session, person.tg, "", org_id=person.org, user_id=person.user, message_id=message_id)  # fmt: skip
        assert person.sent == got


async def test_the_web_leaves_the_platform_bot_to_the_worker_only_with_the_chief_on(
    client, app, db_session, task_app, ada
):
    person = await linked(client, db_session, ada)
    app.dependency_overrides[bot] = lambda: person.tg
    app.dependency_overrides[get_settings] = lambda: chief()
    person.tg.inbox = [Update(1, CHAT, "hello")]
    check = f"{BASE}/connections/telegram/check"
    assert (await client.post(check, headers=ada)).status_code == 200
    assert len(person.tg.inbox) == 1

    app.dependency_overrides[get_settings] = lambda: chief(chief_enabled=False)
    assert (await client.post(check, headers=ada)).status_code == 200
    assert person.tg.inbox == [] and person.sent == []  # as before: read, ignored
    assert (await db_session.scalars(select(TelegramUpdate))).all() == []
    assert (await db_session.scalars(select(Conversation))).all() == []


async def test_what_was_written_before_linking_again_is_not_answered(
    client, db_session, ada
):
    p = await linked(client, db_session, ada)
    await p.writes("Hello")
    await db_session.execute(
        text("UPDATE connections SET connected_at = now() + interval '1 minute'")
    )
    await db_session.commit()
    db_session.expire_all()
    await p.work()
    assert p.sent == [] and await p.said() == []
