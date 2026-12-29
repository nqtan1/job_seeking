"""Row-level security (ADR 0055) proved with raw SQL as a role that is NOT the table owner or a
superuser (those skip policies). The role and its grants are made inside the test transaction, so
the rollback at teardown leaves nothing behind."""

import re
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org, bypass_rls, count_rows, scope_org
from recruitai.modules.agents.models import Permission
from recruitai.modules.candidates import repository as candidates
from recruitai.modules.candidates.schemas import CVInformation, PersonalInfo
from recruitai.modules.letters import repository as letters
from tests.fixtures.db import as_app, as_owner

SRC = Path(__file__).parents[2] / "src" / "recruitai"
COUNT = text("SELECT count(*) FROM permissions")


@pytest.fixture
async def two_orgs(db_session: AsyncSession) -> tuple[UUID, UUID]:
    org_a, org_b, user = uuid4(), uuid4(), uuid4()
    await as_owner(db_session)
    for org in (org_a, org_b):
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
    await db_session.execute(
        text(
            "INSERT INTO users (id, firebase_uid, email, email_verified) "
            "VALUES (:i, :f, 'x@example.test', true)"
        ),
        {"i": user, "f": f"fb-{user}"},
    )
    for org in (
        org_a,
        org_a,
        org_b,
    ):  # as the superuser: policies skipped, seeding is free
        await db_session.execute(
            text(
                "INSERT INTO permissions (id, org_id, user_id, tool_id, daily_cap) "
                "VALUES (:i, :o, :u, 'send_email', 1)"
            ),
            {"i": uuid4(), "o": org, "u": user},
        )
    await as_app(db_session)
    return org_a, org_b


async def test_rls_blocks_other_org(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    org_a, org_b = two_orgs
    await bind_org(db_session, org_a)
    assert (await db_session.execute(COUNT)).scalar_one() == 2  # no WHERE: still only A
    other = text("SELECT count(*) FROM permissions WHERE org_id = :o")
    assert (await db_session.execute(other, {"o": org_b})).scalar_one() == 0
    with pytest.raises(
        Exception, match="row-level security"
    ):  # writing into B is refused
        await db_session.execute(
            text(
                "INSERT INTO permissions (id, org_id, user_id, tool_id, daily_cap) "
                "SELECT :i, :o, user_id, 'x', 1 FROM permissions LIMIT 1"
            ),
            {"i": uuid4(), "o": org_b},
        )


async def test_missing_org_setting_sees_nothing(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    assert (await db_session.execute(COUNT)).scalar_one() == 0
    await bind_org(db_session, uuid4())  # an org with no rows
    assert (await db_session.execute(COUNT)).scalar_one() == 0


async def test_sweep_bypass_only_in_privacy(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    await bypass_rls(db_session)
    assert (await db_session.execute(COUNT)).scalar_one() == 3  # every org, for sweeps
    users = [
        p.relative_to(SRC).as_posix()
        for p in SRC.rglob("*.py")
        if re.search(r"\bbypass_rls\b", p.read_text())
    ]
    assert all(u == "core/db.py" or u.startswith("modules/privacy/") for u in users)


async def test_gate_export_and_sweep_as_the_app_role(
    db_session: AsyncSession, monkeypatch
):
    """The real paths (gate, privacy export, retention sweep) on a role that RLS applies to: the
    audit rows are written and read for the right org, a second org never sees them, and the sweep
    crosses orgs only through ``bypass_rls``."""
    from datetime import UTC, datetime, timedelta

    from recruitai.ai.gateway import FakeLLMGateway
    from recruitai.core import tool_calls
    from recruitai.core import tools as registry
    from recruitai.core.authority import Actor, NeedsReview
    from recruitai.modules.agents import authority_facts
    from recruitai.modules.agents.helpers import service as helpers
    from recruitai.modules.privacy import service as privacy

    mail = registry.Tool(
        "rls_mail",
        "messages",
        (("to", True),),
        ("status",),
        effect="outside",
        target="to",
    )

    async def send(call: registry.Call) -> dict[str, str]:
        return {"status": "sent"}

    monkeypatch.setitem(registry._TOOLS, mail.id, mail)
    monkeypatch.setitem(registry._HANDLERS, mail.id, send)
    authority_facts.install()

    orgs, user = [uuid4(), uuid4()], uuid4()
    await as_owner(db_session)
    for org in orgs:
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
        await db_session.execute(  # an old live event each: the same sweep reaches them
            text(
                "INSERT INTO run_events (org_id, kind, run_id, type, step, at) "
                "VALUES (:o, 'flow', :r, 'done', '{}', :at)"
            ),
            {"o": org, "r": uuid4(), "at": datetime.now(UTC) - timedelta(days=40)},
        )
        await db_session.execute(  # an old row each: the sweep must reach both orgs
            text(
                "INSERT INTO authority_events (id, org_id, at, actor_via, tool_id, outcome, reason) "
                "VALUES (:i, :o, :at, 'flow', 'x', 'allow', 'by_person')"
            ),
            {"i": uuid4(), "o": org, "at": datetime.now(UTC) - timedelta(days=200)},
        )
    await db_session.execute(
        text(
            "INSERT INTO users (id, firebase_uid, email) VALUES (:i, 'fb-rls', 'r@example.test')"
        ),
        {"i": user},
    )
    await as_app(db_session)

    def call(org: UUID) -> registry.Call:
        return registry.Call(
            db_session, FakeLLMGateway(), org, user, None, {"to": "a@example.test"}
        )

    org_a, org_b = orgs
    flow = Actor(org_a, user, "owner", "flow", agent_level=3)
    await tool_calls.invoke(
        mail, call(org_a), actor=flow
    )  # a flow step: allowed, audited
    agent = Actor(org_a, user, "owner", "agent", agent_level=3)
    with pytest.raises(
        NeedsReview
    ):  # an agent at level 3 asks, and the refusal is audited
        await tool_calls.invoke(mail, call(org_a), actor=agent)
    for org in orgs:  # a confirmed card: allowed, audited
        confirm = Actor(org, user, "owner", "confirm", person_present=True)
        await tool_calls.invoke(mail, call(org), actor=confirm)
    await db_session.commit()

    rows = text(
        "SELECT org_id, outcome FROM authority_events WHERE at > now() - interval '1 day'"
    )
    await bind_org(db_session, org_a)
    mine = (await db_session.execute(rows)).all()
    assert {r.org_id for r in mine} == {org_a}
    assert sorted(r.outcome for r in mine) == ["allow", "allow", "review"]
    exported = await helpers.export_data(db_session, org_id=org_a)
    assert {e["org_id"] for e in exported["authority_events"]} == {str(org_a)}
    assert (
        len(exported["authority_events"]) == 4
    )  # the old row is still there before the sweep
    await bind_org(db_session, org_b)  # the other org's session
    assert {r.org_id for r in (await db_session.execute(rows)).all()} == {org_b}

    await privacy.sweep_flow_runs(db_session, now=datetime.now(UTC))
    await db_session.execute(text("RESET ROLE"))
    left = (
        await db_session.execute(text("SELECT count(*) FROM authority_events"))
    ).scalar_one()
    assert left == 4  # both old rows went (two orgs), the four new ones stay
    events = text("SELECT count(*) FROM run_events")
    assert (await db_session.execute(events)).scalar_one() == 0  # old events, both orgs


async def test_secrets_and_tool_settings_obey_rls_as_the_app_role(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    from recruitai.core import secrets
    from recruitai.modules.agents import tool_settings_repository as repo

    org_a, org_b = two_orgs

    await secrets.seal(db_session, org_a, "t.k", "value-a")
    await repo.put_values(db_session, org_id=org_a, tool_id="t", values={"x": 1})
    await secrets.seal(db_session, org_b, "t.k", "value-b")
    assert await secrets.open_(db_session, org_b, "t.k") == "value-b"
    assert await repo.get_values(db_session, org_id=org_a, tool_id="t") == {"x": 1}
    assert await repo.get_values(db_session, org_id=org_b, tool_id="t") == {}

    await bind_org(db_session, org_a)
    for table in ("secrets", "tool_settings"):  # no WHERE: still only the bound org
        count = text(f"SELECT count(*) FROM {table} WHERE org_id <> :o")
        assert (await db_session.execute(count, {"o": org_a})).scalar_one() == 0
    with pytest.raises(Exception, match="row-level security"):
        await db_session.execute(
            text(
                "INSERT INTO secrets (id, org_id, name, ciphertext, key_version) "
                "VALUES (:i, :o, 'x', 'x', 1)"
            ),
            {"i": uuid4(), "o": org_b},
        )


async def test_set_config_once_per_transaction(
    db_session: AsyncSession, db_engine, two_orgs: tuple[UUID, UUID]
):
    """Repository calls in one transaction set the org once; a new transaction or a rolled-back
    savepoint sets it again, so row-level security is never skipped."""
    from sqlalchemy import event

    org_a, org_b = two_orgs
    sent: list[str] = []

    def spy(_conn, _cur, statement, *_args) -> None:
        if "set_config" in statement:
            sent.append(statement)

    event.listen(db_engine.sync_engine, "before_cursor_execute", spy)
    try:
        await bind_org(db_session, org_a)
        await bind_org(db_session, org_a)  # a second repository call
        assert len(sent) == 1
        assert (await db_session.execute(COUNT)).scalar_one() == 2
        await db_session.commit()  # the next transaction sets it again, once
        await bind_org(db_session, org_a)
        assert len(sent) == 2
        savepoint = await db_session.begin_nested()
        await bind_org(db_session, org_b)
        await savepoint.rollback()  # undoes B in Postgres; the session still says B
        await bind_org(db_session, org_b)
        assert len(sent) == 4  # B, then B again after the rollback
        assert (await db_session.execute(COUNT)).scalar_one() == 1
    finally:
        event.remove(db_engine.sync_engine, "before_cursor_execute", spy)


async def test_platform_counts_see_every_org_and_leave_the_policy_on(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    """The admin page's totals: without lifting the policy a protected table counts as empty."""
    org_a, _ = two_orgs
    await bind_org(db_session, org_a)
    assert await count_rows(db_session, Permission) == 3
    assert (await db_session.execute(COUNT)).scalar_one() == 2  # back to one org


async def test_a_request_is_scoped_without_holding_a_connection(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    org_a, _ = two_orgs
    with pytest.raises(RuntimeError):
        scope_org(db_session, org_a)  # a transaction is open: it would not apply
    await db_session.commit()
    scope_org(db_session, org_a)
    assert not db_session.in_transaction()
    await as_app(db_session)
    assert (await db_session.execute(COUNT)).scalar_one() == 2


async def test_a_profile_is_seen_and_changed_by_its_own_org_only(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    """candidate_profiles as the migration leaves it: no WHERE in any of these, still one org."""
    org_a, org_b = two_orgs
    await as_owner(db_session)
    on, forced = (
        await db_session.execute(
            text(
                "SELECT relrowsecurity, relforcerowsecurity FROM pg_class "
                "WHERE oid = 'candidate_profiles'::regclass"
            )
        )
    ).one()
    assert on and forced
    await as_app(db_session)
    for org, name in ((org_a, "Ada"), (org_b, "Bob")):
        info = CVInformation(
            personal_info=PersonalInfo(name=name),
            formations=[], experiences=[], skills=[],
        )  # fmt: skip
        await candidates.upsert(db_session, org_id=org, document_id=None, info=info)

    names = text("SELECT name FROM candidate_profiles")
    db_session.info.clear()
    await db_session.execute(text("SELECT set_config('app.org_id', '', true)"))
    assert (await db_session.execute(names)).all() == []  # no org bound
    await bind_org(db_session, org_a)
    assert (await db_session.scalars(names)).all() == ["Ada"]
    changed = await db_session.execute(text("UPDATE candidate_profiles SET name = 'X'"))
    assert changed.rowcount == 1
    await bind_org(db_session, org_b)
    assert (await db_session.scalars(names)).all() == ["Bob"]


async def test_a_letter_and_its_versions_are_seen_by_their_own_org_only(
    db_session: AsyncSession, two_orgs: tuple[UUID, UUID]
):
    org_a, org_b = two_orgs
    await as_app(db_session)
    for org, subject in ((org_a, "Ada"), (org_b, "Bob")):
        await bind_org(db_session, org)
        letter = await letters.create(
            db_session, org_id=org, job_id=None, template="classic", language="en",
            tone="formal", length="short", company_type="startup",
            content={"subject": subject},
        )  # fmt: skip
        await letters.save_content(db_session, letter, {"subject": f"{subject} 2"})

    for org, subject in ((org_a, "Ada"), (org_b, "Bob")):
        await bind_org(db_session, org)
        said = "SELECT content->>'subject' FROM {}"  # no WHERE
        assert (await db_session.scalars(text(said.format("letters")))).all() == [
            f"{subject} 2"
        ]
        versions = text(said.format("letter_versions") + " ORDER BY n")
        assert (await db_session.scalars(versions)).all() == [subject, f"{subject} 2"]
    await bind_org(db_session, uuid4())
    for table in ("letters", "letter_versions"):
        left = text(f"SELECT count(*) FROM {table}")
        assert (await db_session.scalar(left)) == 0
