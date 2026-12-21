"""Agent skills API (Daybook B15, ADR 0062): write, versions, on/off, caps, names, roles, tenancy."""

from uuid import UUID, uuid4

from sqlalchemy import text

from recruitai.modules.agents.helpers import repository
from recruitai.modules.identity.models import Membership
from tests.integration.test_agent_authority import agent
from tests.integration.test_flows import org_of

BASE = "/api/v1/skills"


async def make(client, who, name="Cite", instructions="Quote every source.", **extra):
    return await client.post(
        BASE, headers=who, json={"name": name, "instructions": instructions, **extra}
    )


async def test_a_skill_can_be_as_long_as_an_imported_file(client, ada):
    """6,000 characters of instructions and a 200-character name are accepted (0066), one more is not."""
    agent_id = await agent(client, ada)
    made = await make(
        client, ada, name="n" * 200, instructions="x" * 6000, agent_id=agent_id
    )
    assert made.status_code == 201, made.text
    path = f"{BASE}/{made.json()['id']}"
    longer = await client.patch(
        path, headers=ada, json={"instructions": "y" * 6000, "based_on": 1}
    )
    assert longer.status_code == 200 and longer.json()["version"] == 2, longer.text
    too = await client.patch(
        path, headers=ada, json={"instructions": "z" * 6001, "based_on": 2}
    )
    assert too.status_code == 422


async def test_create_edit_toggle_delete_and_versions(client, db_session, ada):
    agent_id = await agent(client, ada)
    made = await make(client, ada, name="  Cite  ", agent_id=agent_id)
    assert made.status_code == 201, made.text
    skill = made.json()
    assert (skill["name"], skill["version"], skill["enabled"]) == ("Cite", 1, True)
    path = f"{BASE}/{skill['id']}"

    same = await client.patch(
        path, headers=ada, json={"instructions": "Quote every source.", "based_on": 1}
    )
    assert same.json()["version"] == 1  # unchanged text: no new version
    no_base = await client.patch(path, headers=ada, json={"instructions": "New."})
    assert no_base.status_code == 409 and no_base.json()["code"] == "skill_stale"
    new = await client.patch(
        path, headers=ada, json={"instructions": "Be brief.", "based_on": 1}
    )
    assert new.json()["version"] == 2 and new.json()["instructions"] == "Be brief."
    stale = await client.patch(
        path, headers=ada, json={"instructions": "Other", "based_on": 1}
    )
    assert stale.status_code == 409 and stale.json()["code"] == "skill_stale"
    off = await client.patch(
        path, headers=ada, json={"name": "Brief", "enabled": False}
    )
    assert (off.json()["name"], off.json()["enabled"], off.json()["version"]) == (
        "Brief", False, 2,
    )  # fmt: skip

    org = await org_of(client, ada)
    assert (
        await repository.current_skills(
            db_session, org_id=org, agent_id=UUID(agent_id), limit=5
        )
        == []
    )
    await client.patch(path, headers=ada, json={"enabled": True})
    got = await repository.current_skills(
        db_session, org_id=org, agent_id=UUID(agent_id), limit=5
    )
    assert got == [("Brief", "Be brief.")]
    listed = (await client.get(BASE, headers=ada)).json()["items"]
    assert [s["id"] for s in listed] == [skill["id"]]

    assert (await client.delete(path, headers=ada)).status_code == 204
    assert (await client.delete(path, headers=ada)).status_code == 404
    left = await db_session.execute(
        text("SELECT count(*) FROM skill_versions WHERE skill_id = :k"),
        {"k": skill["id"]},
    )
    assert left.scalar_one() == 0


async def test_caps_names_and_agent_scope(client, db_session, ada, bob):
    mine, theirs = await agent(client, ada), await agent(client, bob)
    for n in range(3):
        assert (await make(client, ada, name=f"S{n}", agent_id=mine)).status_code == 201
    full = await make(client, ada, name="S3", agent_id=mine)
    assert full.status_code == 409 and full.json()["code"] == "skills_active_limit"
    parked = await make(client, ada, name="S3", agent_id=mine, enabled=False)
    assert parked.status_code == 201
    on = await client.patch(
        f"{BASE}/{parked.json()['id']}", headers=ada, json={"enabled": True}
    )
    assert on.status_code == 409 and on.json()["code"] == "skills_active_limit"
    for n in range(2):  # every agent: 2, separate from the agent's own 3
        assert (await make(client, ada, name=f"All{n}")).status_code == 201
    third = await make(client, ada, name="All2")
    assert third.status_code == 409 and third.json()["code"] == "skills_active_limit"

    dup = await make(client, ada, name="s0", agent_id=mine, enabled=False)
    assert dup.status_code == 409 and dup.json()["code"] == "skill_name_taken"
    other_agent = await agent(client, ada)
    assert (await make(client, ada, name="s0", agent_id=other_agent)).status_code == 201
    rename = await client.patch(
        f"{BASE}/{parked.json()['id']}", headers=ada, json={"name": "S1"}
    )
    assert rename.status_code == 409

    assert (await make(client, ada, instructions="x" * 6001)).status_code == 422
    assert (await make(client, ada, name="n" * 201)).status_code == 422
    assert (await make(client, ada, instructions="   ")).status_code == 422
    assert (await make(client, ada, name="Y", agent_id=theirs)).status_code == 404
    assert (await make(client, ada, name="Z", agent_id=str(uuid4()))).status_code == 404
    gone = await agent(client, ada)
    assert (
        await client.delete(f"/api/v1/agents/{gone}", headers=ada)
    ).status_code == 204
    assert (await make(client, ada, name="Q", agent_id=gone)).status_code == 404


async def test_org_cap_of_thirty(client, db_session, ada):
    org = await org_of(client, ada)
    for n in range(30):
        await repository.insert_skill(
            db_session,
            org_id=org,
            agent_id=None,
            name=f"K{n}",
            instructions="x",
            enabled=False,
        )
    await db_session.commit()
    over = await make(client, ada, name="One more", enabled=False)
    assert over.status_code == 409 and over.json()["code"] == "skills_limit"
    assert len((await client.get(BASE, headers=ada)).json()["items"]) == 30


async def test_member_reads_only_and_tenants_stay_apart(client, db_session, ada, bob):
    org, their_org = await org_of(client, ada), await org_of(client, bob)
    bob_own = {**bob, "X-Org-Id": str(their_org)}
    bob_id = (await client.get("/api/v1/me", headers=bob)).json()["user"]["id"]
    db_session.add(Membership(org_id=org, user_id=UUID(bob_id), role="member"))
    await db_session.flush()
    member = {**bob, "X-Org-Id": str(org)}
    mine = (await make(client, ada)).json()
    path = f"{BASE}/{mine['id']}"
    assert (await client.get(BASE, headers=member)).status_code == 200
    for method, url, body in (
        ("post", BASE, {"name": "N", "instructions": "x"}),
        ("patch", path, {"enabled": False}),
        ("delete", path, None),
    ):
        kw = {"json": body} if body else {}
        got = await client.request(method, url, headers=member, **kw)
        assert got.status_code == 403, url

    theirs = (await make(client, bob_own, name="Secret")).json()  # bob's own org
    assert [
        s["id"] for s in (await client.get(BASE, headers=bob_own)).json()["items"]
    ] == [theirs["id"]]
    for method, kw in (("patch", {"json": {"name": "X"}}), ("delete", {})):
        got = await client.request(method, path, headers=bob_own, **kw)
        assert got.status_code == 404, method
