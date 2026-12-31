"""Calendar blocks (Daybook B13): planning only proposes (nothing reaches Google before the person
approves), approving writes each block once, and without a working Google connection the gate
says ``not_connected``. Google is a fake transport: no real call."""

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway, TextDelta, ToolCall, ToolCalls
from recruitai.ai.prompts.coach import PROMPT_VERSION
from recruitai.ai.prompts.session import FEATURE
from recruitai.config import get_settings
from recruitai.core import tool_calls
from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Denied
from recruitai.modules.agents.connections import google
from recruitai.modules.agents.connections import repository as repo
from recruitai.modules.agents.connections.models import Connection
from recruitai.modules.agents.helpers.schemas import MAX_TOOLS
from recruitai.modules.calendar import service
from recruitai.modules.calendar.service import CalendarInvalid
from recruitai.modules.coach import service as coach
from recruitai.modules.privacy import service as privacy
from recruitai.modules.work import loop, review
from tests.integration.coach_replies import with_tools
from tests.integration.test_connections_mcp import user_of
from tests.integration.test_work_sessions import pick, start, state

CALENDAR = "work@example.test"
CONNECTIONS = "/api/v1/connections/google"
TOKENS = {"access_token": "a1", "refresh_token": "r1", "scope": google.SCOPE}


class FakeGoogle:
    """Google's token, free/busy and events endpoints. The next 24 hours are busy."""

    def __init__(self) -> None:
        self.events: list[dict[str, str]] = []
        self.agenda: list[
            dict[str, Any]
        ] = []  # events already in the person's calendar
        self.refused = False  # the refresh token was revoked at Google
        self.down = False  # Google answers nothing useful
        self.asked = 0  # token calls
        self.changes: list[tuple[str, str, Any]] = []  # (method, event id, body)
        self.revokes = 0  # revoke calls received
        self.revoke_down = False  # Google does not answer a revoke
        self.busy_until = datetime.now(UTC) + timedelta(days=1)

    def handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/revoke":
            self.revokes += 1
            if self.revoke_down:
                raise httpx.ConnectError("down", request=request)
            return httpx.Response(200)
        if request.url.host == "oauth2.googleapis.com":
            self.asked += 1
            if self.down:
                return httpx.Response(503)
            if self.refused:
                return httpx.Response(400, json={"error": "invalid_grant"})
            return httpx.Response(200, json=TOKENS)
        if request.method in ("PATCH", "DELETE"):  # a change to one existing event
            if request.url.path.endswith("/gone1"):
                return httpx.Response(404, json={"error": {"code": 404}})
            body = json.loads(request.content) if request.content else None
            self.changes.append(
                (request.method, request.url.path.rsplit("/", 1)[1], body)
            )
            return httpx.Response(204 if body is None else 200, json=body or None)
        if request.method == "GET" and not request.url.path.endswith("/events"):
            wanted = request.url.path.rsplit("/", 1)[1]  # one event
            found = next((e for e in self.agenda if e["id"] == wanted), None)
            return httpx.Response(200 if found else 404, json=found or {})
        if request.method == "GET":  # the person's next events
            return httpx.Response(
                200, json={"items": self.agenda, "timeZone": "Europe/Paris"}
            )
        body = json.loads(request.content)
        if request.url.path.endswith("/freeBusy"):
            busy = {
                "start": datetime.now(UTC).isoformat(),
                "end": self.busy_until.isoformat(),
            }
            return httpx.Response(200, json={"calendars": {CALENDAR: {"busy": [busy]}}})
        assert unquote(request.url.path.split("/")[4]) == CALENDAR
        if "id" not in body:  # one event at an exact time: Google picks the id
            self.changes.append(("POST", "", body))
            return httpx.Response(200, json=body)
        if any(e["id"] == body["id"] for e in self.events):
            return httpx.Response(409, json={"error": {"code": 409}})
        self.events.append(body)
        return httpx.Response(200, json={"id": body["id"]})


@pytest.fixture
def fake_google(monkeypatch: pytest.MonkeyPatch) -> FakeGoogle:
    settings = get_settings().model_copy(
        update={
            "google_oauth_client_id": "client-123",
            "google_oauth_client_secret": "synthetic-secret",
        }
    )
    monkeypatch.setattr(google, "get_settings", lambda: settings)
    fake = FakeGoogle()
    transport = httpx.MockTransport(fake.handle)
    monkeypatch.setattr(
        google, "http_client", lambda: httpx.AsyncClient(transport=transport)
    )
    return fake


async def connect(client, who) -> None:
    started = await client.post(
        f"{CONNECTIONS}/authorize", headers=who, json={"calendar_id": CALENDAR}
    )
    state_ = parse_qs(urlsplit(started.json()["url"]).query)["state"][0]
    done = await client.post(
        f"{CONNECTIONS}/callback", headers=who, json={"code": "c", "state": state_}
    )
    assert done.status_code == 200, done.text


async def blocks(db: AsyncSession, org: UUID) -> list[tuple]:
    rows = await db.execute(
        text(
            "SELECT id, starts_at, ends_at, status FROM calendar_blocks WHERE org_id = :o ORDER BY starts_at"
        ),
        {"o": org},
    )
    return [tuple(r) for r in rows]


async def waiting_for_approval(client, db, llm: FakeLLMGateway, who, fake: FakeGoogle):
    """A session that planned two blocks and now asks to write them to Google."""
    await connect(client, who)
    org, sid = await start(client, who, "Plan my week")
    llm.queue(
        FEATURE,
        pick(
            "calendar_plan_week",
            tasks="Write report | 90\nRead papers",
            timezone="Europe/Paris",
        ),
    )
    assert await loop.step(db, llm, org_id=org, session_id=sid)
    ids = ",".join(str(b[0]) for b in await blocks(db, org))
    llm.queue(FEATURE, pick("calendar_add_blocks", block_ids=ids, calendar_id=CALENDAR))
    assert not await loop.step(db, llm, org_id=org, session_id=sid)
    return org, sid, ids


async def test_a_plan_proposes_free_time_and_nothing_reaches_google_before_approve(
    client, db_session, fake_llm, task_app, fake_google, ada, bob
):
    org, sid, ids = await waiting_for_approval(
        client, db_session, fake_llm, ada, fake_google
    )

    planned = await blocks(db_session, org)
    assert [b[3] for b in planned] == ["proposed", "proposed"]
    assert all(
        b[1] >= fake_google.busy_until for b in planned
    )  # the busy day is left alone
    assert sorted(b[2] - b[1] for b in planned) == [
        timedelta(hours=1),
        timedelta(minutes=90),
    ]
    assert (await state(db_session, sid))[0][:2] == ("waiting", "needs_review")
    assert fake_google.events == []
    # another org cannot write ada's blocks, even into its own connected calendar
    await connect(client, bob)
    bob_org, bob_user = await state_of(client, bob)
    call = registry.Call(
        db_session,
        fake_llm,
        bob_org,
        bob_user,
        None,
        {"block_ids": ids, "calendar_id": CALENDAR},
    )
    with pytest.raises(CalendarInvalid):
        await tool_calls.invoke(
            registry.get("calendar_add_blocks"), call,
            actor=tool_calls.person_actor(bob_org, bob_user, "confirm"),
        )  # fmt: skip
    assert fake_google.events == []


async def state_of(client, who) -> tuple[UUID, UUID]:
    me = (await client.get("/api/v1/me", headers=who)).json()
    return UUID(me["active_org_id"]), UUID(me["user"]["id"])


async def test_approving_writes_each_block_once(
    client, db_session, fake_llm, task_app, fake_google, ada
):
    org, sid, ids = await waiting_for_approval(
        client, db_session, fake_llm, ada, fake_google
    )
    user = await user_of(client, ada)

    await review.approve(db_session, org_id=org, user_id=user, session_id=sid)
    with pytest.raises(review.SessionNotWaiting):
        await review.approve(db_session, org_id=org, user_id=user, session_id=sid)
    assert fake_google.events == []  # approving queues the step; its job writes
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)
    assert sorted(e["id"] for e in fake_google.events) == sorted(
        UUID(i).hex for i in ids.split(",")
    )
    assert [b[3] for b in await blocks(db_session, org)] == ["written", "written"]
    # the write used one slot of the daily cap in the effects ledger
    used = await db_session.scalar(
        text(
            "SELECT count(*) FROM flow_effects WHERE org_id = :o AND kind = 'calendar_add_blocks'"
        ),
        {"o": org},
    )
    assert used == 1
    # asked again (a resumed step, a second flow run): nothing is written twice
    call = registry.Call(
        db_session,
        fake_llm,
        org,
        user,
        None,
        {"block_ids": ids, "calendar_id": CALENDAR},
    )
    again = await tool_calls.invoke(
        registry.get("calendar_add_blocks"),
        call,
        actor=tool_calls.person_actor(org, user, "confirm"),
    )
    assert again == {"status": "already done"} and len(fake_google.events) == 2


async def test_a_reviewer_approving_acts_as_the_session_person_not_as_themselves(
    client, db_session, fake_llm, task_app, fake_google, ada
):
    org, sid, _ids = await waiting_for_approval(
        client, db_session, fake_llm, ada, fake_google
    )
    person = await user_of(client, ada)
    reviewer = uuid4()  # another member: no Google connection, no cap use of their own

    await review.approve(db_session, org_id=org, user_id=reviewer, session_id=sid)
    assert await loop.step(db_session, fake_llm, org_id=org, session_id=sid)

    assert len(fake_google.events) == 2  # the person's connection did the write
    users = await db_session.scalars(
        text("SELECT user_id FROM flow_effects WHERE kind = 'calendar_add_blocks'")
    )
    assert set(users) == {person}  # the person's cap, not the reviewer's
    plan = await db_session.scalar(
        text(
            "SELECT plan->>'approved_by' FROM session_steps WHERE session_id = :s AND state = 'ok' AND tool_id = 'calendar_add_blocks'"
        ),
        {"s": sid},
    )
    assert plan == str(reviewer)  # who approved stays on the step


async def test_deleting_an_account_revokes_its_google_tokens_and_never_waits_on_google(
    client, db_session, fake_google, fake_storage, ada, bob
):
    for who in (ada, bob):
        await connect(client, who)
    org, user = await state_of(client, ada)
    bob_org, bob_user = await state_of(client, bob)

    await privacy.delete_account(
        db_session, fake_storage, user_id=user, delete_identity=_no_identity
    )
    assert fake_google.revokes == 1  # once per connection
    fake_google.revoke_down = True  # Google is down: the deletion still happens
    await privacy.delete_account(
        db_session, fake_storage, user_id=bob_user, delete_identity=_no_identity
    )
    assert fake_google.revokes == 2
    left = await db_session.scalar(
        text("SELECT count(*) FROM connections WHERE org_id = ANY(:o)"),
        {"o": [org, bob_org]},
    )
    assert left == 0


async def test_disconnecting_google_revokes_at_google_and_still_disconnects_when_google_is_down(
    client, fake_google, ada
):
    for down in (False, True):
        fake_google.revoke_down = down
        await connect(client, ada)
        gone = await client.delete(CONNECTIONS, headers=ada)
        assert gone.status_code == 204
    assert fake_google.revokes == 2
    assert (await client.delete(CONNECTIONS, headers=ada)).status_code == 404


async def _no_identity() -> None:
    return None


async def test_without_a_working_google_connection_the_gate_says_not_connected(
    client, db_session, fake_llm, fake_google, ada
):
    org, user = await state_of(client, ada)
    call = registry.Call(
        db_session, fake_llm, org, user, None, {"tasks": "Write report"}
    )
    agent = Actor(org, user, "owner", "session")
    plan = registry.get("calendar_plan_week")

    with pytest.raises(Denied) as never:  # never connected
        await tool_calls.invoke(plan, call, actor=agent)
    await connect(client, ada)
    fake_google.refused = (
        True  # revoked at Google: the first call finds out and marks it expired
    )
    with pytest.raises(google.NotConnected):
        await tool_calls.invoke(plan, call, actor=agent)
    with pytest.raises(Denied) as expired:
        await tool_calls.invoke(plan, call, actor=agent)
    assert never.value.reason == expired.value.reason == "not_connected"
    assert fake_google.events == []
    assert await blocks(db_session, org) == []


async def test_keys_typed_in_the_app_are_sealed_and_used_instead_of_the_servers(
    client, monkeypatch, fake_google, ada, bob
):
    """Without server keys Google is unavailable; a person's own keys make it available for them
    alone, are never sent back, and an unknown or oversized key is refused by name."""
    empty = get_settings().model_copy(
        update={"google_oauth_client_id": "", "google_oauth_client_secret": ""}
    )
    monkeypatch.setattr(google, "get_settings", lambda: empty)
    keys = "/api/v1/connections/keys"
    authorize = f"{CONNECTIONS}/authorize"
    assert (await client.post(authorize, headers=ada, json={})).status_code == 503

    own = {
        "google_oauth_client_id": "mine-1",
        "google_oauth_client_secret": "mine-secret",
    }
    saved = await client.put(keys, headers=ada, json={"values": own})
    assert saved.json() == {
        "saved": ["google_oauth_client_id", "google_oauth_client_secret"]
    }
    assert "mine-secret" not in saved.text
    started = await client.post(authorize, headers=ada, json={})
    assert parse_qs(urlsplit(started.json()["url"]).query)["client_id"] == ["mine-1"]
    assert (await client.get("/api/v1/connections", headers=ada)).json()[
        "google_available"
    ]
    assert (
        await client.post(authorize, headers=bob, json={})
    ).status_code == 503  # not bob's
    assert (await client.get(keys, headers=bob)).json() == {"saved": []}

    bad = await client.put(keys, headers=ada, json={"values": {"database_url": "x"}})
    assert bad.status_code == 422
    cleared = await client.put(keys, headers=ada, json={"values": {k: "" for k in own}})
    assert cleared.json() == {"saved": []}


async def test_today_lists_the_persons_own_google_events(
    client, db_session, fake_llm, fake_google: FakeGoogle, ada
) -> None:
    """Their own events show on Today (all-day and cancelled ones left out), nothing before they
    connect, and Google down leaves the rest of Today working."""
    who = ada
    start = datetime.now(UTC) + timedelta(hours=2)

    def at(h: int) -> dict[str, str]:
        return {"dateTime": (start + timedelta(hours=h)).isoformat()}

    fake_google.agenda = [
        {"id": "e1", "summary": "Dentist\nCall", "start": at(0), "end": at(1)},
        {"id": "e2", "summary": "Holiday", "start": {"date": "2030-01-01"}, "end": {"date": "2030-01-02"}},
        {"id": "e3", "summary": "Gone", "status": "cancelled", "start": at(2), "end": at(3)},
    ]  # fmt: skip

    async def today() -> httpx.Response:
        return await client.get("/api/v1/today", headers=who)

    assert (await today()).json()["calendar"] == []
    await connect(client, who)
    lines = (await today()).json()["calendar"]
    assert [i["title"] for i in lines] == ["Dentist Call"]
    assert lines[0]["link"] == {"route": "calendar", "ids": {}}

    org, user = await state_of(
        client, who
    )  # the Assistant reads the same events as a tool
    call = registry.Call(db_session, fake_llm, org, user, None, {})
    tool = registry.get("calendar_events")
    assert tool.chat and tool.effect == "read"
    out = await tool_calls.invoke(tool, call, actor=Actor(org, user, "owner", "chat"))
    assert "Dentist Call" in out["text"] and "Holiday" not in out["text"]


async def test_calendar_range_has_events_and_planned_blocks_for_their_person_only(
    client, db_session, fake_llm, task_app, fake_google, ada, bob
):
    """Day, Week and Month read one range: Google events and planned blocks in time order; a range
    that is reversed or longer than 45 days is refused; nobody else sees any of it."""
    start = datetime.now(UTC)
    fake_google.agenda = [
        {
            "id": "e1",
            "summary": "Dentist",
            "start": {"dateTime": (start + timedelta(days=2)).isoformat()},
            "end": {"dateTime": (start + timedelta(days=2, hours=1)).isoformat()},
        }
    ]

    def span(days: int, begin: datetime = start) -> dict[str, str]:
        return {
            "start": begin.isoformat(),
            "end": (begin + timedelta(days=days)).isoformat(),
        }

    async def calendar(who, **q):
        return await client.get("/api/v1/calendar", headers=who, params=q)

    before = (await calendar(ada, **span(7))).json()
    # not connected: nothing, no error
    assert before == {"connected": False, "google": "off", "items": []}
    await waiting_for_approval(client, db_session, fake_llm, ada, fake_google)
    got = (await calendar(ada, **span(7))).json()
    assert got["connected"]
    assert sorted(i["source"] for i in got["items"]) == ["block", "block", "google"]
    assert [i["starts_at"] for i in got["items"]] == sorted(
        i["starts_at"] for i in got["items"]
    )
    assert {i["status"] for i in got["items"] if i["source"] == "block"} == {"proposed"}

    assert (
        await calendar(ada, **span(45))
    ).status_code == 200  # the longest month view
    assert (await calendar(ada, **span(46))).status_code == 422
    assert (await calendar(ada, **span(-1))).status_code == 422
    assert (await calendar(bob, **span(7))).json() == {
        "connected": False,
        "google": "off",
        "items": [],
    }


async def test_the_assistant_can_rename_move_and_delete_one_event_of_their_own_calendar(
    client, db_session, fake_llm, task_app, fake_google, ada, bob
):
    """Update and delete are level-3 writes on the person's connected calendar only: a moved event
    ends after it starts, an id is never a path, a gone event is reported, and the change shows at
    once (the minute cache is dropped)."""
    await connect(client, ada)
    org, user = await state_of(client, ada)
    who = tool_calls.person_actor(org, user, "confirm")

    async def run(name: str, **inputs: str):
        call = registry.Call(db_session, fake_llm, org, user, None, inputs)
        return await tool_calls.invoke(registry.get(name), call, actor=who)

    base = {"event_id": "abc12345", "calendar_id": CALENDAR}
    assert (await run("calendar_update_event", **base, title="Dentist (moved)",
        new_start="2030-01-02T10:00:00+01:00", new_end="2030-01-02T11:00:00+01:00"))["status"] == "updated"  # fmt: skip
    assert (await run("calendar_delete_event", **base))["status"] == "deleted"
    assert [(m, i) for m, i, _ in fake_google.changes] == [
        ("PATCH", "abc12345"),
        ("DELETE", "abc12345"),
    ]
    assert fake_google.changes[0][2]["summary"] == "Dentist (moved)"
    for bad in (
        {"new_start": "2030-01-02T10:00:00+01:00"},  # one end only
        {
            "new_start": "2030-01-02T11:00:00+01:00",
            "new_end": "2030-01-02T10:00:00+01:00",
        },
        {},  # nothing to change
        {"event_id": "../calendars", "title": "x"},
        {"calendar_id": "someone@else.test", "title": "x"},
    ):
        with pytest.raises(CalendarInvalid):
            await run("calendar_update_event", **{**base, **bad})
    with pytest.raises(google.EventGone):
        await run("calendar_delete_event", **{**base, "event_id": "gone1"})
    assert len(fake_google.changes) == 2  # nothing refused reached Google


async def test_the_chat_proposes_a_calendar_change_and_only_the_click_makes_it(
    app, client, db_session, fake_llm, task_app, fake_google, ada
):
    """ADR 0076: the card names the event as Google has it (never the model's words), a time with
    no offset is in the event's own zone, a gone event proposes nothing, and Google hears of a
    change only after the person confirmed. Not connected is said as such."""
    app.dependency_overrides[get_settings] = with_tools
    org, user = await state_of(client, ada)
    conv = await coach.create_conversation(db_session, org_id=org, job_id=None)
    cid = conv.id

    async def turn(*calls: ToolCall) -> tuple[list[dict], list[dict]]:
        """(the cards, what the model heard back)"""
        fake_llm.queue_turn(PROMPT_VERSION, [ToolCalls(list(calls), raw=None)])
        fake_llm.queue_turn(PROMPT_VERSION, [TextDelta("Confirmez la carte.")])
        got = [
            e
            async for e in coach.stream_reply(
                db_session, fake_llm, with_tools(), org_id=org, user_id=user,
                conversation_id=cid, content="Annule ma sortie",
            )
        ]  # fmt: skip
        heard = fake_llm.converse_calls[-1]["turns"][-1].results
        return [d for n, d in got if n == "proposal"], [r.result for r in heard]

    async def confirm(card: dict) -> dict:
        path = f"/api/v1/coach/conversations/{cid}/actions/{card['action_id']}"
        return (
            await client.post(path, headers=ada, json={"decision": "confirm"})
        ).json()

    _, (heard,) = await turn(ToolCall("calendar_events", {}))
    assert heard["error"] == "not_connected"
    offered = {t.name for t in fake_llm.converse_calls[-1]["tools"]}
    assert {
        "calendar_events",
        "calendar_create_event",
        "calendar_delete_event",
    } <= offered
    assert len(offered) <= MAX_TOOLS and "send_email" not in offered

    await connect(client, ada)
    paris = {"timeZone": "Europe/Paris"}
    fake_google.agenda = [
        {
            "id": "market1", "summary": "Go to the market!",
            "start": {"dateTime": "2030-01-02T17:00:00+01:00", **paris},
            "end": {"dateTime": "2030-01-02T18:00:00+01:00", **paris},
        }
    ]  # fmt: skip
    base = {"event_id": "market1", "calendar_id": "whatever the model says"}
    cards, heard = await turn(
        ToolCall("calendar_delete_event", base),
        ToolCall("calendar_delete_event", {**base, "event_id": "gone1"}),
        # to a day in summer time: the zone is known, not just today's offset
        ToolCall(
            "calendar_update_event",
            {**base, "new_start": "2030-07-02T19:00", "new_end": "2030-07-02T20:00"},
        ),
    )
    assert [c["summary"] for c in cards] == [
        "Delete “Go to the market!” (2030-01-02 17:00–18:00) from your calendar",
        "Change “Go to the market!” (2030-01-02 17:00–18:00) to: 2030-07-02 19:00–20:00",
    ]
    assert heard[1]["error"] == "event_gone"
    assert fake_google.changes == []  # nothing before the click

    assert (await confirm(cards[1]))["status"] == "done"
    assert (await confirm(cards[0]))["status"] == "done"
    assert [(m, i) for m, i, _ in fake_google.changes] == [
        ("PATCH", "market1"),
        ("DELETE", "market1"),
    ]
    assert fake_google.changes[0][2] == {
        "start": {"dateTime": "2030-07-02T19:00:00+02:00"},
        "end": {"dateTime": "2030-07-02T20:00:00+02:00"},
    }

    # adding one: a time with no offset is in the calendar's own zone, a bad one proposes nothing
    new = {
        "title": "Dentist", "calendar_id": "whatever the model says",
        "new_start": "2030-07-06T15:00", "new_end": "2030-07-06T16:00",
    }  # fmt: skip
    fake_google.changes.clear()
    cards, heard = await turn(
        ToolCall("calendar_create_event", new),
        ToolCall("calendar_create_event", {**new, "new_end": "2030-07-06T14:00"}),
    )
    assert [c["summary"] for c in cards] == [
        "Add “Dentist” to your calendar: 2030-07-06 15:00–16:00"
    ]
    assert heard[1]["error"] == "calendar_invalid"
    assert fake_google.changes == []
    assert (await confirm(cards[0]))["status"] == "done"
    await confirm(cards[0])  # a second click adds no second event
    assert fake_google.changes == [
        (
            "POST",
            "",
            {
                "summary": "Dentist",
                "start": {"dateTime": "2030-07-06T15:00:00+02:00"},
                "end": {"dateTime": "2030-07-06T16:00:00+02:00"},
            },
        )
    ]


async def test_a_new_event_goes_only_to_the_connected_calendar_and_an_empty_one_knows_its_zone(
    client, db_session, fake_llm, task_app, fake_google, ada
):
    await connect(client, ada)
    org, user = await state_of(client, ada)
    who = tool_calls.person_actor(org, user, "confirm")

    async def run(name: str, **inputs: str):
        call = registry.Call(db_session, fake_llm, org, user, None, inputs)
        return await tool_calls.invoke(registry.get(name), call, actor=who)

    assert "(Europe/Paris)" in (await run("calendar_events"))["text"]
    good = {
        "title": "Dentist", "calendar_id": CALENDAR,
        "new_start": "2030-01-05T15:00", "new_end": "2030-01-05T16:00",
    }  # fmt: skip
    for bad in ({"calendar_id": "someone@else.test"}, {"title": " \n "}):
        with pytest.raises(CalendarInvalid):
            await run("calendar_create_event", **{**good, **bad})
    assert fake_google.changes == []
    assert (await run("calendar_create_event", **good))["status"] == "created"
    assert fake_google.changes[0][2]["start"] == {
        "dateTime": "2030-01-05T15:00:00+01:00"
    }


async def test_the_chat_colors_many_events_on_one_card(
    app, client, db_session, fake_llm, task_app, fake_google, ada
):
    """ADR 0088: one card names every event by its new color, a repeating one once; an event that
    has the color already is left out; the click sends the color and nothing else; the agenda and
    the agent then read Google's color."""
    app.dependency_overrides[get_settings] = with_tools
    await connect(client, ada)
    org, user = await state_of(client, ada)
    conv = await coach.create_conversation(db_session, org_id=org, job_id=None)
    cid = conv.id
    first = datetime.now(UTC).replace(microsecond=0) + timedelta(minutes=5)

    def event(id: str, title: str, days: int, **more: str) -> dict[str, Any]:
        begin = first + timedelta(days=days)
        return {
            "id": id, "summary": title, **more,
            "start": {"dateTime": begin.isoformat()},
            "end": {"dateTime": (begin + timedelta(minutes=30)).isoformat()},
        }  # fmt: skip

    fake_google.agenda = [
        event("maths_1", "Maths", 0, recurringEventId="maths"),
        event("maths_2", "Maths", 1, recurringEventId="maths"),
        event("call1", "Interview | Acme", 2, colorId="8"),
        event("sport1", "Sport", 3, colorId="5"),
        event("gone1", "Moved away", 4),
    ]

    async def turn(call: ToolCall) -> tuple[list[dict], dict]:
        fake_llm.queue_turn(PROMPT_VERSION, [ToolCalls([call], raw=None)])
        fake_llm.queue_turn(PROMPT_VERSION, [TextDelta("Confirmez la carte.")])
        got = [
            e
            async for e in coach.stream_reply(
                db_session, fake_llm, with_tools(), org_id=org, user_id=user,
                conversation_id=cid, content="Mets des couleurs",
            )
        ]  # fmt: skip
        heard = fake_llm.converse_calls[-1]["turns"][-1].results[0].result
        return [d for n, d in got if n == "proposal"], heard

    async def color(colors: str) -> tuple[list[dict], dict]:
        return await turn(
            ToolCall("calendar_update_event", {"calendar_id": "x", "colors": colors})
        )

    _, heard = await turn(ToolCall("calendar_events", {"days": "45"}))
    listed = str(heard)
    assert "Maths (repeats) [id maths_1] [color none]" in listed
    assert "maths_2" not in listed and "[color graphite]" in listed

    for bad, code in (
        ("pink | call1", "calendar_invalid"),
        ("tomato | ../call1", "calendar_invalid"),
        ("tomato | made_up", "event_gone"),
        ("banana | sport1", "nothing_to_change"),
    ):
        cards, heard = await color(bad)
        assert (cards, heard["error"]) == ([], code)

    cards, _ = await color(
        "Blueberry | maths_1, maths_2\ntomato | call1, gone1\nbanana | sport1"
    )
    (card,) = cards
    assert card["summary"] == "Change event colors in your calendar (3)"
    lines = [x.split(" | ", 2) for x in card["args"]["events"].splitlines()]
    assert [(c, t) for c, _, t in lines] == [
        ("blueberry", "Maths"),
        ("tomato", "Interview | Acme"),
        ("tomato", "Moved away"),
    ]
    assert lines[0][1].endswith("↻") and not lines[1][1].endswith("↻")
    assert fake_google.changes == []  # nothing before the click

    path = f"/api/v1/coach/conversations/{cid}/actions/{card['action_id']}"
    done = (await client.post(path, headers=ada, json={"decision": "confirm"})).json()
    assert done["status"] == "done"
    assert done["result"]["colored"] == "2/3"  # the one gone meanwhile stops nothing
    assert sorted(fake_google.changes) == [
        ("PATCH", "call1", {"colorId": "11"}),
        ("PATCH", "maths", {"colorId": "9"}),
    ]

    span = {
        "start": (first - timedelta(hours=1)).isoformat(),
        "end": (first + timedelta(days=5)).isoformat(),
    }
    items = (await client.get("/api/v1/calendar", headers=ada, params=span)).json()
    colors = {i["id"]: i["color"] for i in items["items"]}
    assert (colors["call1"], colors["maths_1"]) == ("graphite", None)

    # a new event takes the color of its kind
    new = {
        "title": "Physics", "calendar_id": "x", "color": "blueberry",
        "new_start": "2030-07-06T15:00", "new_end": "2030-07-06T16:00",
    }  # fmt: skip
    fake_google.changes.clear()
    (card,), _ = await turn(ToolCall("calendar_create_event", new))
    path = f"/api/v1/coach/conversations/{cid}/actions/{card['action_id']}"
    await client.post(path, headers=ada, json={"decision": "confirm"})
    assert fake_google.changes[0][2]["colorId"] == "9"


async def test_a_link_google_ended_is_told_once_and_never_looks_like_a_free_day(
    client, db_session, fake_llm, task_app, fake_google, ada, bob, caplog
):
    """Google ends a link without a word (7 days after it was made while the OAuth app is in "Testing").
    The morning check finds out and tells the person; the calendar says why it is empty, and the
    Assistant gets an error, not "nothing planned"."""
    await connect(client, ada)
    await connect(client, bob)
    org, user = await state_of(client, ada)
    now = datetime.now(UTC)
    span = {"start": now.isoformat(), "end": (now + timedelta(days=1)).isoformat()}

    async def seen(who) -> str:
        got = (await client.get("/api/v1/calendar", headers=who, params=span)).json()
        assert got["connected"] is (got["google"] == "on")
        return got["google"]

    async def told(who) -> list[dict[str, str]]:
        chat = (await client.get("/api/v1/coach/assistant", headers=who)).json()
        url = f"/api/v1/coach/conversations/{chat['id']}/messages"
        said = (await client.get(url, headers=who)).json()
        return [m["meta"]["inbox"] for m in said if (m["meta"] or {}).get("inbox")]

    async def ask() -> dict[str, str]:
        call = registry.Call(
            db_session, fake_llm, org, user, None, {"timezone": "Europe/Paris"}
        )
        actor = Actor(org, user, "owner", "chat")
        return await tool_calls.invoke(registry.get("calendar_events"), call, actor=actor)  # fmt: skip

    # not answering for a moment: said, and the link is kept
    fake_google.down = True
    assert await seen(ada) == "down"
    with pytest.raises(google.GoogleUnavailable):
        await ask()
    assert await google.check_all(db_session) == 0
    fake_google.down = False
    assert await seen(ada) == "on" and await told(ada) == []

    await db_session.execute(
        text("UPDATE connections SET connected_at = :at WHERE user_id = :u"),
        {"at": now - timedelta(days=7, hours=1), "u": user},
    )
    db_session.expire_all()
    service._events.clear()
    fake_google.refused = True
    with pytest.raises(google.NotConnected):
        await ask()
    assert await seen(ada) == "expired"
    assert await google.check_all(db_session) == 1  # bob's; ada's is known
    assert await google.check_all(db_session) == 0
    for who in (ada, bob):  # once each
        assert await told(who) == [{"kind": "connection_lost", "link": google.FIX}]
    lost = [r for r in caplog.records if r.message == "google_connection_lost"]
    assert [r.age_days for r in lost] == [7, 0]

    fake_google.refused = False
    await connect(client, ada)
    assert await seen(ada) == "on"


async def test_a_late_refusal_does_not_end_a_link_made_since(
    client, db_session, fake_google, ada
):
    await connect(client, ada)
    org, user = await state_of(client, ada)
    row = await repo.get(db_session, org_id=org, user_id=user, provider="google")
    old = Connection(id=row.id, connected_at=row.connected_at - timedelta(days=7))
    assert not await repo.expire(db_session, old)
    assert await google.link_status(db_session, org_id=org, user_id=user) == "active"
