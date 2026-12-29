"""The authority gate in front of every tool call (ADR 0054): each path obeys it, each decision
leaves one audit row, and a permission of another org never counts."""

import asyncio
import json
from datetime import UTC, datetime
from typing import cast

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.core import tool_calls
from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Denied, Level, NeedsReview, Via
from recruitai.core.db import bind_org
from recruitai.modules.agents import authority_facts
from recruitai.modules.agents.helpers.models import Agent
from recruitai.modules.agents.models import AuthorityEvent, Permission
from recruitai.modules.identity.models import Organization, User
from tests.fixtures.db import purge_tenant
from tests.fixtures.org_data import seed_org
from tests.integration.test_coach_router import _proposed
from tests.integration.test_privacy_export import _export_zip

SENT: list[str] = []


async def _send(call: registry.Call) -> dict[str, str]:
    SENT.append(call.get("to"))
    return {"status": "sent"}


async def _write(call: registry.Call) -> dict[str, str]:
    return {"status": "saved"}


EMAIL = registry.Tool(
    "test_send", "messages", (("to", True),), ("status",),
    effect="outside", target="to",
)  # fmt: skip
SAVE = registry.Tool("test_save", "core", (), ("status",), effect="write")
CAPPED = registry.Tool(
    "test_capped", "core", (), ("status",), effect="write", cap=registry.Cap(1)
)


@pytest.fixture(autouse=True)
def tools(monkeypatch):
    authority_facts.install()
    SENT.clear()
    for tool, handler in ((EMAIL, _send), (SAVE, _write), (CAPPED, _write)):
        monkeypatch.setitem(registry._TOOLS, tool.id, tool)
        monkeypatch.setitem(registry._HANDLERS, tool.id, handler)


async def _tenant(db: AsyncSession, tag: str) -> tuple[Organization, User]:
    org, user = (
        Organization(name=tag, kind="personal"),
        User(firebase_uid=f"fb-{tag}", email=f"{tag}@example.test"),
    )
    db.add_all([org, user])
    await db.flush()
    return org, user


def _actor(org: Organization, user: User, via: str, level: int = 3) -> Actor:
    return Actor(
        org.id, user.id, "owner", cast(Via, via), agent_level=cast(Level, level)
    )


async def _run(db, tool, org, user, via, level=3, **values):
    call = registry.Call(db, FakeLLMGateway(), org.id, user.id, None, values)
    return await tool_calls.invoke(tool, call, actor=_actor(org, user, via, level))


async def _events(db, org) -> list[tuple[str, str, str]]:
    rows = await db.execute(
        select(AuthorityEvent.tool_id, AuthorityEvent.outcome, AuthorityEvent.reason)
        .where(AuthorityEvent.org_id == org.id)
        .order_by(AuthorityEvent.at, AuthorityEvent.id)
    )
    return [tuple(r) for r in rows]


async def _always_room(actor, tool, call) -> bool:
    return True


async def test_each_path_obeys_gate(db_session: AsyncSession, monkeypatch):
    db = db_session
    org, user = await _tenant(db, "gate")
    # an agent at level 3 may not send on its own: it asks, nothing is sent
    with pytest.raises(NeedsReview) as asked:
        await _run(db, EMAIL, org, user, "agent", to="a@example.test")
    assert asked.value.code == "needs_review" and SENT == []
    # a flow step is the person's own design (temporary, until B9): allowed, traced as by_flow
    await _run(db, EMAIL, org, user, "flow", to="f@example.test")
    assert SENT == ["f@example.test"]
    SENT.clear()
    # the person confirms the card: it is sent once
    out = await _run(db, EMAIL, org, user, "confirm", to="a@example.test")
    assert out == {"status": "sent"} and SENT == ["a@example.test"]
    # an agent below the level of the tool is refused
    with pytest.raises(Denied) as low:
        await _run(db, SAVE, org, user, "agent", level=1)
    assert low.value.code == "above_level"
    # a paused org stops writes at once
    org.agents_paused_at = datetime.now(UTC)
    await db.flush()
    with pytest.raises(Denied) as paused:
        await _run(db, SAVE, org, user, "agent")
    assert paused.value.code == "paused"
    org.agents_paused_at = None
    await db.flush()
    # a cap used up refuses (the gate keeps the ledger for ``session`` callers)
    await _run(db, CAPPED, org, user, "session")
    with pytest.raises(Denied) as capped:
        await _run(db, CAPPED, org, user, "session")
    assert capped.value.code == "cap_reached"
    # the ledger refuses after the check said yes (a race lost): a deny row, never an allow one
    monkeypatch.setattr(authority_facts, "_cap_left", _always_room)
    with pytest.raises(Denied) as late:
        await _run(db, CAPPED, org, user, "session")
    assert late.value.code == "cap_reached"
    assert await _events(db, org) == [
        ("test_send", "review", "needs_review"),
        ("test_send", "allow", "by_flow"),
        ("test_send", "allow", "by_person"),
        ("test_save", "deny", "above_level"),
        ("test_save", "deny", "paused"),
        ("test_capped", "allow", "ok"),
        ("test_capped", "deny", "cap_reached"),
        ("test_capped", "deny", "cap_reached"),
    ]


async def test_cross_tenant_permission_ignored(db_session: AsyncSession):
    db = db_session
    a, ua = await _tenant(db, "perma")
    b, ub = await _tenant(db, "permb")
    for org, user in ((b, ub), (a, ua)):
        await bind_org(db, org.id)
        db.add(
            Permission(
                org_id=org.id, user_id=user.id, tool_id=EMAIL.id,
                target="x@example.test", daily_cap=1,
            )
        )  # fmt: skip
        await db.flush()
        if org is b:  # only org B has one so far: org A still has to ask
            with pytest.raises(NeedsReview):
                await _run(db, EMAIL, a, ua, "agent", 4, to="x@example.test")
    # org A's own permission lets a level-4 agent through, once (its daily cap is 1)
    await _run(db, EMAIL, a, ua, "agent", 4, to="X@example.test")
    with pytest.raises(NeedsReview):
        await _run(db, EMAIL, a, ua, "agent", 4, to="x@example.test")
    with pytest.raises(NeedsReview):  # another recipient is not covered
        await _run(db, EMAIL, a, ua, "agent", 4, to="y@example.test")
    allowed = await db.scalar(
        select(AuthorityEvent.permission_id).where(
            AuthorityEvent.org_id == a.id, AuthorityEvent.outcome == "allow"
        )
    )
    mine = await db.scalar(select(Permission.id).where(Permission.org_id == a.id))
    assert allowed == mine


async def test_a_permission_can_be_for_one_agent(db_session: AsyncSession):
    db = db_session
    org, user = await _tenant(db, "agentperm")
    await bind_org(db, org.id)
    mine, other = (
        Agent(org_id=org.id, name=n, avatar={}, current_version=1) for n in ("a", "b")
    )
    db.add_all([mine, other])
    await db.flush()
    db.add(
        Permission(
            org_id=org.id, user_id=user.id, tool_id=EMAIL.id, agent_id=mine.id,
            daily_cap=5,
        )
    )  # fmt: skip
    await db.flush()
    call = registry.Call(
        db, FakeLLMGateway(), org.id, user.id, None, {"to": "a@x.test"}
    )
    for agent, expected in ((other, NeedsReview), (mine, None)):
        actor = Actor(org.id, user.id, "owner", "agent", agent.id, 4)
        if expected:
            with pytest.raises(expected):
                await tool_calls.invoke(EMAIL, call, actor=actor)
        else:
            await tool_calls.invoke(EMAIL, call, actor=actor)
    assert (await _events(db, org))[-1] == ("test_send", "allow", "by_permission")


async def test_two_calls_at_once_cannot_both_take_the_last_use(
    db_engine: AsyncEngine,
):
    async with AsyncSession(db_engine, expire_on_commit=False) as db:
        org, user = await _tenant(db, "race")
        await bind_org(db, org.id)
        db.add(
            Permission(org_id=org.id, user_id=user.id, tool_id=EMAIL.id, daily_cap=1)
        )
        await db.commit()
        org_id, user_id = org.id, user.id

    async def one(tool: registry.Tool, via: str, level: int) -> str:
        async with AsyncSession(db_engine, expire_on_commit=False) as db:
            actor = Actor(
                org_id, user_id, "owner", cast(Via, via), agent_level=cast(Level, level)
            )
            call = registry.Call(
                db, FakeLLMGateway(), org_id, user_id, None, {"to": "r@x.test"}
            )
            try:
                await tool_calls.invoke(tool, call, actor=actor)
                await db.commit()
                return "allow"
            except (NeedsReview, Denied) as exc:
                return exc.code

    try:
        by_permission = await asyncio.gather(
            *(one(EMAIL, "agent", 4) for _ in range(2))
        )
        by_ledger = await asyncio.gather(*(one(CAPPED, "session", 3) for _ in range(2)))
        assert sorted(by_permission) == ["allow", "needs_review"]
        assert sorted(by_ledger) == ["allow", "cap_reached"]
        async with AsyncSession(db_engine) as db:
            await bind_org(db, org_id)
            rows = await db.execute(
                text(
                    "SELECT tool_id, count(*) FROM authority_events"
                    " WHERE org_id = :o AND outcome = 'allow' GROUP BY tool_id"
                ),
                {"o": org_id},
            )
            assert sorted(tuple(r) for r in rows) == [
                ("test_capped", 1),
                ("test_send", 1),
            ]
    finally:
        await purge_tenant(db_engine, org_id=org_id, user_id=user_id)


async def test_the_real_confirm_path_leaves_one_row(
    app, client, fake_llm, ada, db_session: AsyncSession
):
    conv_id, [action_id] = await _proposed(app, client, fake_llm, ada, "Likes tea")
    url = f"/api/v1/coach/conversations/{conv_id}/actions/{action_id}"
    assert (await client.post(url, headers=ada, json={"decision": "confirm"})).json()["status"] == "done"  # fmt: skip
    org = (await client.get("/api/v1/me", headers=ada)).json()["active_org_id"]
    rows = (
        await db_session.execute(
            text(
                "SELECT actor_via, outcome, reason FROM authority_events"
                " WHERE org_id = :o AND tool_id = 'remember'"
            ),
            {"o": org},
        )
    ).all()
    # a chat tool is a write (A2) and chat has no outside tool: "ok", not "by_person"
    assert [tuple(r) for r in rows] == [("confirm", "allow", "ok")]


async def test_the_export_has_permissions_and_events(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, fake_storage
):
    a = await seed_org(db_session, "authexp", llm=fake_llm, storage=fake_storage)
    db_session.add_all(
        [
            Permission(
                org_id=a.org_id, user_id=a.user.id, tool_id="send_email", daily_cap=2
            ),
            AuthorityEvent(
                org_id=a.org_id, actor_via="agent", tool_id="send_email",
                outcome="review", reason="needs_review",
            ),
        ]
    )  # fmt: skip
    await db_session.flush()
    archive = await _export_zip(db_session, fake_storage, a)
    for name in ("permissions.json", "authority_events.json"):
        assert len(json.loads(archive.read(name))) == 1
