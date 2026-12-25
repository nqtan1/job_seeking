"""GET /api/v1/me: the auth+tenancy pipeline end to end, walkthrough §3 Flow A."""

import httpx


async def test_first_visit_provisions_and_returns_onboarding(
    client: httpx.AsyncClient, emulator_token
):
    token = emulator_token("uid-me-1", "me1@example.test")

    resp = await client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})

    assert resp.status_code == 200
    body = resp.json()
    assert body["user"]["email"] == "me1@example.test"
    assert body["onboarding"] == {"has_profile": False}
    assert body["active_org_id"]  # a real org id, freshly provisioned


async def test_returning_user_gets_the_same_active_org(
    client: httpx.AsyncClient, emulator_token
):
    token = emulator_token("uid-me-2", "me2@example.test")
    first = await client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})

    second = await client.get(
        "/api/v1/me", headers={"Authorization": f"Bearer {token}"}
    )

    assert first.json()["active_org_id"] == second.json()["active_org_id"]


async def test_missing_auth_is_401_problem_json(client: httpx.AsyncClient):
    resp = await client.get("/api/v1/me")

    assert resp.status_code == 401
    assert resp.headers["content-type"] == "application/problem+json"
    assert resp.json()["code"] == "unauthorized"


async def test_onboarding_has_profile_turns_true_once_a_profile_exists(
    client, fake_llm, emulator_token
):
    from tests.integration.test_matching_router import _add_profile

    headers = {
        "Authorization": f"Bearer {emulator_token('uid-onb', 'onb@example.com')}"
    }
    before = (await client.get("/api/v1/me", headers=headers)).json()
    assert before["onboarding"] == {"has_profile": False}

    await _add_profile(client, fake_llm, headers)

    after = (await client.get("/api/v1/me", headers=headers)).json()
    assert after["onboarding"] == {"has_profile": True}


async def test_my_ai_calls_show_metadata_of_my_org_only(
    client: httpx.AsyncClient, emulator_token, db_session
):
    from uuid import UUID

    from recruitai.ai.usage import AiCall

    async def me(uid: str):
        h = {"Authorization": f"Bearer {emulator_token(uid, f'{uid}@example.test')}"}
        return h, UUID(
            (await client.get("/api/v1/me", headers=h)).json()["active_org_id"]
        )

    ada, ada_org = await me("uid-ai-ada")
    _bob, bob_org = await me("uid-ai-bob")
    for org, feature in ((ada_org, "fit@1"), (bob_org, "letter@1")):
        db_session.add(
            AiCall(org_id=org, feature=feature, model="m", prompt_version=feature,
                   input_tokens=10, output_tokens=5, latency_ms=1, status="ok")
        )  # fmt: skip
    await db_session.commit()

    rows = (await client.get("/api/v1/me/ai-calls", headers=ada)).json()

    assert [r["feature"] for r in rows] == ["fit@1"]
    assert set(rows[0]) == {
        "feature",
        "model",
        "status",
        "input_tokens",
        "output_tokens",
        "at",
    }


async def test_the_today_layout_is_kept_per_person_and_never_loses_the_reviews(
    client: httpx.AsyncClient, emulator_token
):
    ada, bob = (
        {"Authorization": f"Bearer {emulator_token(f'uid-lay-{n}', f'{n}@lay.test')}"}
        for n in ("ada", "bob")
    )

    async def save(blocks: object) -> int:
        body = {"today_blocks": blocks}
        r = await client.patch("/api/v1/me/preferences", json=body, headers=ada)
        return r.status_code

    async def layout(who: dict[str, str]) -> object:
        return (await client.get("/api/v1/me", headers=who)).json()["today_blocks"]

    def flow(n: int) -> dict[str, str]:
        flow_id = f"00000000-0000-4000-8000-0000000000{n:02d}"
        return {"kind": "flow", "column": "left", "flow_id": flow_id}

    needs = {"kind": "needs", "column": "right"}
    assert await layout(ada) is None  # the standard page

    full = [needs | {"title": "À relire"}, *(flow(n) for n in range(11))]
    assert await save(full) == 204
    saved = await layout(ada)
    assert [b["title"] for b in saved][:2] == ["À relire", None]
    assert [b["flow_id"] for b in saved][1] == flow(0)["flow_id"]
    assert await layout(bob) is None

    for bad in (
        [*full, flow(11)],  # 13 blocks
        [flow(1)],  # no reviews
        [needs, flow(1), flow(1)],
        [needs, {"kind": "flow", "column": "left"}],
        [needs | {"flow_id": flow(1)["flow_id"]}],
        [needs | {"title": "a\x00b"}],
    ):
        assert await save(bad) == 422
    assert await layout(ada) == saved

    assert await save(None) == 204
    assert await layout(ada) is None
