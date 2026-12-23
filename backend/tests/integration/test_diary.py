"""The diary: /api/v1/diary, its writing job and its automatic tick (ADR 0077). Run as a plain
database role: the tests' superuser would skip row-level security."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.ai.prompts.diary import PROMPT_VERSION
from recruitai.config import get_settings
from recruitai.core.errors import UpstreamUnavailable
from recruitai.modules.diary import service, tasks
from recruitai.modules.diary.story import DiaryDraft, DraftLine
from recruitai.modules.privacy import service as privacy

URL = "/api/v1/diary"
ZONE = "Europe/Paris"
WEEK = {"period": "week", "on": "2026-03-25", "timezone": ZONE}


@pytest.fixture(autouse=True)
async def _setup(db_session: AsyncSession, task_app, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(get_settings(), "diary_enabled", True)
    for sql in (
        "CREATE ROLE rls_diary_test NOSUPERUSER",
        "GRANT USAGE ON SCHEMA public TO rls_diary_test",
        "GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_diary_test",
        "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO rls_diary_test",
        "SET LOCAL ROLE rls_diary_test",
    ):
        await db_session.execute(text(sql))


class Person:
    def __init__(
        self, client: httpx.AsyncClient, db: AsyncSession, headers: dict[str, str]
    ) -> None:
        self.client, self.db, self.headers = client, db, headers

    async def start(self) -> "Person":
        me = (await self.client.get("/api/v1/me", headers=self.headers)).json()
        self.ids = {
            "org_id": UUID(me["active_org_id"]),
            "user_id": UUID(me["user"]["id"]),
        }
        return self

    async def get(self, path: str = "", **params: Any) -> Any:
        got = await self.client.get(URL + path, params=params, headers=self.headers)
        assert got.status_code == 200, got.text
        return got.json()

    async def sql(self, statement: str, **values: Any) -> Any:
        """Seed or look, as this person's org."""
        await self.db.execute(
            text("SELECT set_config('app.org_id', :o, true)"),
            {"o": str(self.ids["org_id"])},
        )
        return await self.db.execute(
            text(statement),
            {**values, "o": self.ids["org_id"], "u": self.ids["user_id"]},
        )

    async def ticked(self, title: str, at: str | datetime) -> str:
        row = uuid4()
        when = datetime.fromisoformat(at) if isinstance(at, str) else at
        await self.sql(
            "INSERT INTO todos (id, org_id, user_id, title, done_at, created_at)"
            " VALUES (:i, :o, :u, :t, :at, :at)",
            i=row,
            t=title,
            at=when,
        )
        await self.db.commit()
        return str(row)

    async def write(self, **body: Any) -> str:
        got = await self.client.post(URL, json={**WEEK, **body}, headers=self.headers)
        assert got.status_code == 202, got.text
        return got.json()["page_id"]

    async def run_job(
        self, llm: FakeLLMGateway, page_id: str, run: UUID | None = None
    ) -> str | None:
        found = await self.sql(
            "SELECT task_run_id FROM diary_pages WHERE id = :i", i=UUID(page_id)
        )
        return await service.write_page(
            self.db,
            llm,
            **self.ids,
            page_id=UUID(page_id),
            task_run_id=run or found.scalar_one_or_none() or uuid4(),
            automatic=False,
        )


@pytest.fixture
async def ada_(client, db_session, ada) -> Person:
    return await Person(client, db_session, ada).start()


@pytest.fixture
async def bob_(client, db_session, bob) -> Person:
    return await Person(client, db_session, bob).start()


def _draft(line: str = "You moved forward.") -> DiaryDraft:
    return DiaryDraft(summary=[DraftLine(text=line, facts=["f1"])])


async def test_a_page_is_written_and_a_rewrite_keeps_the_person_s_own_words(
    ada_: Person,
    fake_llm: FakeLLMGateway,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    await ada_.ticked("Sent the CV", "2026-03-24T10:00:00+00:00")
    page_id = await ada_.write()
    assert await ada_.write() == page_id  # asked twice: one job
    jobs = await db_session.execute(
        text(
            "SELECT args FROM procrastinate_jobs"
            " WHERE task_name = 'diary:write' AND args->>'page_id' = :p"
        ),
        {"p": page_id},
    )
    (args,) = [r.args for r in jobs]

    @asynccontextmanager
    async def same_session() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("recruitai.worker.session_factory", same_session)
    monkeypatch.setattr(
        "recruitai.ai.dependencies.build_llm_gateway", lambda *a, **k: fake_llm
    )
    fake_llm.queue(PROMPT_VERSION, _draft())
    await tasks.write(**args)
    page = await ada_.get(f"/{page_id}")
    assert page["status"] == "ready" and page["counts"] == {"todo": 1}
    assert page["story"]["summary"][0]["facts"] == [page["facts"][0]["ref"]]
    assert page["excerpt"] == "You moved forward."

    one = f"{URL}/{page_id}"
    patch = {"own_words": "Proud.", "edited_summary": "Mine."}
    await ada_.client.patch(one, json=patch, headers=ada_.headers)
    only = await ada_.client.patch(
        one, json={"edited_summary": "Again."}, headers=ada_.headers
    )
    assert only.json()["own_words"] == "Proud."  # only the fields sent change
    words = await ada_.client.patch(one, json={"own_words": None}, headers=ada_.headers)
    assert words.json()["own_words"] == ""
    assert words.json()["edited_summary"] == "Again."
    await ada_.client.patch(one, json={"own_words": "Proud."}, headers=ada_.headers)
    blank = await ada_.client.patch(
        one, json={"edited_summary": " \n "}, headers=ada_.headers
    )
    assert blank.json()["edited_summary"] is None  # the written one is back
    await ada_.client.patch(one, json={"edited_summary": "Mine."}, headers=ada_.headers)

    await ada_.write()
    fake_llm.queue(PROMPT_VERSION, _draft("Told anew."))
    assert await ada_.run_job(fake_llm, page_id) is None
    page = await ada_.get(f"/{page_id}")
    assert page["own_words"] == "Proud." and page["edited_summary"] is None
    assert page["excerpt"] == "Told anew."
    assert "Proud." not in str(fake_llm.calls[-1].parts)

    # a failed rewrite says so and loses nothing
    await ada_.write()
    fake_llm.queue(PROMPT_VERSION, _draft("You did 77 things."))
    assert await ada_.run_job(fake_llm, page_id) == "diary_unverified"
    page = await ada_.get(f"/{page_id}")
    assert page["status"] == "failed" and page["excerpt"] == "Told anew."


async def test_the_week_is_the_person_s_week(ada_: Person):
    # 22:30 UTC on Sunday 22 March is Sunday in Paris; on Sunday 29 March (summer time) it is
    # already Monday 30 there
    await ada_.ticked("Before", "2026-03-22T22:30:00+00:00")
    await ada_.ticked("Monday", "2026-03-22T23:30:00+00:00")
    await ada_.ticked("After", "2026-03-29T22:30:00+00:00")
    page_id = await ada_.write()
    llm = FakeLLMGateway()
    llm.queue(PROMPT_VERSION, _draft())
    await ada_.run_job(llm, page_id)
    page = await ada_.get(f"/{page_id}")
    assert [f["title"] for f in page["facts"]] == ["Monday"]
    assert (page["starts_on"], page["ends_on"]) == ("2026-03-23", "2026-03-29")


async def test_a_quiet_period_and_a_failed_call(ada_: Person):
    llm = FakeLLMGateway()  # nothing queued: any call raises
    page_id = await ada_.write()
    await ada_.run_job(llm, page_id)
    assert (await ada_.get(f"/{page_id}"))["status"] == "quiet" and llm.calls == []

    await ada_.ticked("Done", "2026-03-24T10:00:00+00:00")
    await ada_.write()

    class Down(FakeLLMGateway):
        async def generate(self, **_: Any) -> Any:
            raise UpstreamUnavailable("down", code="ai_unavailable")

    assert await ada_.run_job(Down(), page_id) == "ai_unavailable"
    page = await ada_.get(f"/{page_id}")
    assert page["status"] == "failed" and page["error_code"] == "ai_unavailable"
    assert page["counts"] == {"todo": 1} and page["story"] is None


async def test_future_stale_deleted_and_the_list(ada_: Person):
    future = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
    got = await ada_.client.post(URL, json={**WEEK, "on": future}, headers=ada_.headers)
    assert got.status_code == 422

    page_id = await ada_.write()
    first_run = (
        await ada_.sql(
            "SELECT task_run_id FROM diary_pages WHERE id = :i", i=UUID(page_id)
        )
    ).scalar_one()
    await ada_.sql(
        "UPDATE diary_pages SET writing_since = now() - interval '11 minutes'"
    )
    await ada_.db.commit()
    page = await ada_.get(f"/{page_id}")
    assert page["status"] == "failed" and page["error_code"] == "diary_timeout"
    assert await ada_.write() == page_id  # it can be written again
    llm = FakeLLMGateway()
    await ada_.run_job(llm, page_id, run=first_run)  # the old job writes nothing
    assert (await ada_.get(f"/{page_id}"))["status"] == "writing"

    day = await ada_.write(period="day", on="2026-03-23")  # same first day as the week
    month = await ada_.write(period="month", on="2026-02-10")
    first = await ada_.get(limit=1)
    assert {i["id"] for i in first["items"]} == {page_id, day}
    rest = await ada_.get(before=first["next_before"])
    assert [i["id"] for i in rest["items"]] == [month] and rest["next_before"] is None

    gone = await ada_.client.delete(f"{URL}/{page_id}", headers=ada_.headers)
    assert gone.status_code == 204
    await ada_.run_job(llm, page_id)
    missing = await ada_.client.get(f"{URL}/{page_id}", headers=ada_.headers)
    assert missing.status_code == 404


async def test_another_person_reads_and_changes_nothing(
    ada_: Person, bob_: Person, monkeypatch: pytest.MonkeyPatch
):
    await ada_.ticked("Private", datetime.now(UTC))
    page_id = await ada_.write()
    one, client, bob = f"{URL}/{page_id}", bob_.client, bob_.headers
    assert (await client.get(one, headers=bob)).status_code == 404
    patched = await client.patch(one, json={"own_words": "x"}, headers=bob)
    assert patched.status_code == 404
    assert (await client.delete(one, headers=bob)).status_code == 404
    assert (await bob_.get())["items"] == []
    preview = await bob_.get("/now", timezone=ZONE)
    assert preview["facts"] == [] and preview["page_id"] is None
    assert await bob_.write() != page_id
    mine = {**(await ada_.get("/settings")), "automatic": True}
    await ada_.client.put(f"{URL}/settings", json=mine, headers=ada_.headers)
    assert (await bob_.get("/settings"))["automatic"] is False

    monkeypatch.setattr(get_settings(), "diary_enabled", False)
    assert (await client.get(URL, headers=bob)).status_code == 404


async def test_chats_and_calendar_are_left_out_until_switched_on(
    ada_: Person, monkeypatch: pytest.MonkeyPatch
):
    now = datetime.now(UTC)
    asked: list[int] = []

    async def events(*_: Any, **__: Any) -> list[dict[str, Any]]:
        asked.append(1)
        return [{"id": "e1", "title": "Dentist", "starts_at": now, "ends_at": now}]

    monkeypatch.setattr("recruitai.modules.calendar.service.events_between", events)
    monkeypatch.setattr(get_settings(), "helpers_enabled", True)
    chat = uuid4()
    await ada_.sql("INSERT INTO conversations (id, org_id) VALUES (:i, :o)", i=chat)
    await ada_.sql(
        "INSERT INTO messages (id, org_id, conversation_id, role, content)"
        " VALUES (:i, :o, :c, 'user', 'How do I negotiate?')",
        i=uuid4(),
        c=chat,
    )
    await ada_.db.commit()

    assert (await ada_.get("/now", timezone=ZONE))["facts"] == [] and not asked
    wanted = {"include_calendar": True, "include_chats": True, "timezone": ZONE}
    saved = await ada_.client.put(f"{URL}/settings", json=wanted, headers=ada_.headers)
    assert saved.status_code == 200
    found = await ada_.get("/now", timezone=ZONE)
    assert {f["title"] for f in found["facts"]} == {"Dentist", "How do I negotiate?"}


async def test_the_month_keeps_what_its_pages_kept(ada_: Person):
    todo = await ada_.ticked("Kept", "2026-03-24T10:00:00+00:00")
    llm = FakeLLMGateway()
    week = await ada_.write()
    llm.queue(PROMPT_VERSION, _draft("A good week."))
    await ada_.run_job(llm, week)
    await ada_.sql("DELETE FROM todos WHERE id = :i", i=UUID(todo))
    await ada_.db.commit()

    month = await ada_.write(period="month")
    llm.queue(PROMPT_VERSION, _draft())
    await ada_.run_job(llm, month)
    page = await ada_.get(f"/{month}")
    assert [f["title"] for f in page["facts"]] == ["Kept"]
    assert "A good week." in str(llm.calls[-1].parts)

    # writing the week again starts from what it kept: never an empty page in its place
    await ada_.write()
    llm.queue(PROMPT_VERSION, _draft("Told anew."))
    await ada_.run_job(llm, week)
    page = await ada_.get(f"/{week}")
    assert page["status"] == "ready" and page["excerpt"] == "Told anew."
    assert [f["title"] for f in page["facts"]] == ["Kept"]


async def test_a_month_never_repeats_what_was_switched_off_since(
    ada_: Person, monkeypatch: pytest.MonkeyPatch
):
    at = datetime(2026, 3, 24, 9, tzinfo=UTC)

    async def events(*_: Any, **__: Any) -> list[dict[str, Any]]:
        return [{"id": "e1", "title": "Dentist", "starts_at": at, "ends_at": at}]

    monkeypatch.setattr("recruitai.modules.calendar.service.events_between", events)
    monkeypatch.setattr(get_settings(), "helpers_enabled", True)
    await ada_.ticked("Kept", "2026-03-24T10:00:00+00:00")
    on = {"include_calendar": True, "timezone": ZONE}
    await ada_.client.put(f"{URL}/settings", json=on, headers=ada_.headers)
    llm = FakeLLMGateway()
    week = await ada_.write()
    llm.queue(PROMPT_VERSION, _draft("You saw the Dentist."))
    await ada_.run_job(llm, week)
    assert "Dentist" in str((await ada_.get(f"/{week}"))["story"])

    off = {**on, "include_calendar": False}
    await ada_.client.put(f"{URL}/settings", json=off, headers=ada_.headers)
    month = await ada_.write(period="month")
    llm.queue(PROMPT_VERSION, _draft())
    await ada_.run_job(llm, month)
    assert "Dentist" not in str(llm.calls[-1].parts)
    assert [f["title"] for f in (await ada_.get(f"/{month}"))["facts"]] == ["Kept"]


async def test_the_tick_writes_each_page_once_and_tells_only_the_period(
    ada_: Person, db_session: AsyncSession
):
    sunday = datetime(2026, 3, 29, 18, 30, tzinfo=UTC)  # 20:30 in Paris
    settings = {"automatic": True, "timezone": ZONE}
    await ada_.client.put(f"{URL}/settings", json=settings, headers=ada_.headers)
    for n in range(8):
        await ada_.ticked(f"Secret {n}", sunday - timedelta(hours=1))
    await ada_.sql("UPDATE users SET last_active_at = :at WHERE id = :u", at=sunday)
    await db_session.commit()

    early = sunday - timedelta(hours=1)
    assert await privacy.diary_tick(db_session, now=early) == 0
    assert await privacy.diary_tick(db_session, now=sunday) == 2  # week + full day
    assert await privacy.diary_tick(db_session, now=sunday) == 0
    pages = (await ada_.get())["items"]
    assert sorted(p["period"] for p in pages) == ["day", "week"]

    llm = FakeLLMGateway()
    llm.queue(PROMPT_VERSION, _draft())
    week = next(p["id"] for p in pages if p["period"] == "week")
    run = await ada_.sql(
        "SELECT task_run_id FROM diary_pages WHERE id = :i", i=UUID(week)
    )
    await service.write_page(
        db_session,
        llm,
        **ada_.ids,
        page_id=UUID(week),
        task_run_id=run.scalar_one(),
        automatic=True,
    )
    told = await ada_.sql(
        "SELECT content, meta->'inbox'->>'link' AS link FROM messages"
        " WHERE meta->'inbox'->>'kind' = 'diary_ready'"
    )
    ((content, link),) = told.all()
    assert link == f"/diary/{week}" and "week" in content and "Secret" not in content
