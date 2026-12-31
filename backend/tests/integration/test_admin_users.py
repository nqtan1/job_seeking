"""GET /api/v1/admin/users: only a verified, allowlisted email gets in."""

import uuid

import httpx

from recruitai.config import get_settings
from tests.fixtures.auth import mint_emulator_token


async def test_only_an_allowlisted_verified_email_can_list_users(
    client: httpx.AsyncClient, app, emulator_token
):
    tag = uuid.uuid4().hex[:8]
    boss_email, other_email = f"boss-{tag}@example.test", f"nobody-{tag}@example.test"
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"admin_emails": [boss_email]}
    )
    boss = {
        "Authorization": f"Bearer {mint_emulator_token(f'uid-boss-{tag}', boss_email)}"
    }
    other = {
        "Authorization": f"Bearer {emulator_token(f'uid-nobody-{tag}', other_email)}"
    }
    await client.get("/api/v1/me", headers=other)  # provisions a user to find

    assert (await client.get("/api/v1/admin/users", headers=other)).status_code == 403
    assert (await client.get("/api/v1/admin/users")).status_code == 401
    ok = await client.get(f"/api/v1/admin/users?q=nobody-{tag}", headers=boss)
    assert ok.status_code == 200
    body = ok.json()
    assert body["total"] == 1 and body["items"][0]["email"] == other_email
    assert "firebase_uid" not in body["items"][0]


async def test_stats_are_aggregates_for_admins_only(
    client: httpx.AsyncClient, app, emulator_token, db_session
):
    from recruitai.ai.usage import AiCall

    tag = uuid.uuid4().hex[:8]
    boss_email = f"boss-{tag}@example.test"
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"admin_emails": [boss_email]}
    )
    boss = {
        "Authorization": f"Bearer {mint_emulator_token(f'uid-boss-{tag}', boss_email)}"
    }
    unverified = mint_emulator_token(
        f"uid-n-{tag}", f"n-{tag}@example.test", verified=False
    )
    other = {"Authorization": f"Bearer {unverified}"}

    before = (await client.get("/api/v1/admin/stats", headers=boss)).json()
    # one AI call by an unverified account counts, one by the verified admin does not
    for who in (other, boss):
        me = (await client.get("/api/v1/me", headers=who)).json()
        db_session.add(
            AiCall(
                org_id=uuid.UUID(me["active_org_id"]),
                user_id=uuid.UUID(me["user"]["id"]),
                feature="fit",
                model="m",
                prompt_version="fit@1",
                latency_ms=1,
                status="ok",
            )
        )
    await db_session.flush()
    assert (await client.get("/api/v1/admin/stats", headers=other)).status_code == 403
    body = (await client.get("/api/v1/admin/stats", headers=boss)).json()
    assert body["ai_calls_unverified_30d"] == before["ai_calls_unverified_30d"] + 1
    assert body["users"]["total"] >= 1 and body["users"]["new_7d"] >= 1
    assert set(body["content"]) == {"profiles", "jobs", "letters", "applications"}
    assert isinstance(body["applications_by_status"], dict)


async def test_block_refuses_every_request_until_unblocked_and_is_audited(
    client: httpx.AsyncClient, app, emulator_token, db_session, caplog
):
    from sqlalchemy import select

    from recruitai.modules.identity.models import AdminAction

    tag = uuid.uuid4().hex[:8]
    boss_email = f"boss-{tag}@example.test"
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"admin_emails": [boss_email]}
    )
    boss = {
        "Authorization": f"Bearer {mint_emulator_token(f'uid-boss-{tag}', boss_email)}"
    }
    victim_token = emulator_token(f"uid-v-{tag}", f"v-{tag}@example.test")
    victim = {"Authorization": f"Bearer {victim_token}"}
    assert (await client.get("/api/v1/me", headers=victim)).status_code == 200
    listed = (await client.get(f"/api/v1/admin/users?q=v-{tag}", headers=boss)).json()
    victim_id = listed["items"][0]["id"]
    assert listed["items"][0]["blocked"] is False

    assert (
        await client.post(f"/api/v1/admin/users/{victim_id}/block", headers=victim)
    ).status_code == 403
    # Admin writes need a recent sign-in (step-up), reads do not. A negative max age makes any
    # sign-in too old, without waiting.
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"admin_emails": [boss_email], "stepup_max_age_seconds": -60}
    )
    stale = await client.post(f"/api/v1/admin/users/{victim_id}/block", headers=boss)
    assert stale.status_code == 401 and stale.json()["recent"] is True
    assert (await client.get("/api/v1/admin/users", headers=boss)).status_code == 200
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"admin_emails": [boss_email]}
    )
    await client.get("/api/v1/me", headers=boss)  # the admin's own row, for admin_id
    caplog.clear()
    with caplog.at_level("INFO", logger="recruitai.modules.identity.service"):
        assert (
            await client.post(f"/api/v1/admin/users/{victim_id}/block", headers=boss)
        ).status_code == 204
    # alerting reads this event: ids only, never an email
    (event,) = [r for r in caplog.records if r.getMessage() == "admin_action"]
    assert (event.action, event.target_id) == ("block", victim_id) and event.admin_id
    assert "@" not in str(vars(event))
    # The token the user already holds stops working at once.
    assert (await client.get("/api/v1/me", headers=victim)).status_code == 403
    assert (await client.get(f"/api/v1/admin/users?q=v-{tag}", headers=boss)).json()[
        "items"
    ][0]["blocked"] is True

    assert (
        await client.post(f"/api/v1/admin/users/{victim_id}/unblock", headers=boss)
    ).status_code == 204
    assert (await client.get("/api/v1/me", headers=victim)).status_code == 200
    # the free try's system user (ADR 0047) stays blocked: admin routes do not see it
    demo_user = "00000000-0000-0000-0000-00000000d3e1"
    unblock_demo = await client.post(
        f"/api/v1/admin/users/{demo_user}/unblock", headers=boss
    )
    assert unblock_demo.status_code == 404

    actions = (await db_session.execute(select(AdminAction.action))).scalars().all()
    assert actions.count("block") >= 1 and actions.count("unblock") >= 1


async def test_ai_console_shows_usage_per_feature_and_model_overrides_are_audited_and_reversible(
    client: httpx.AsyncClient, app, emulator_token, db_session
):
    from uuid import UUID

    from sqlalchemy import select

    from recruitai.ai import overrides
    from recruitai.ai.usage import AiCall
    from recruitai.config import AgentLLM

    overrides.invalidate()
    tag = uuid.uuid4().hex[:8]
    boss_email = f"boss-{tag}@example.test"
    base = get_settings().model_copy(update={"admin_emails": [boss_email]})
    app.dependency_overrides[get_settings] = lambda: base
    boss = {
        "Authorization": f"Bearer {mint_emulator_token(f'uid-boss-{tag}', boss_email)}"
    }
    user = {
        "Authorization": f"Bearer {emulator_token(f'uid-ai-{tag}', f'ai-{tag}@example.test')}"
    }
    me = (await client.get("/api/v1/me", headers=user)).json()
    for ms, status in ((100, "ok"), (300, "ok"), (900, "error")):
        db_session.add(
            AiCall(
                org_id=UUID(me["active_org_id"]),
                user_id=UUID(me["user"]["id"]),
                feature="fit",
                model="m",
                prompt_version="fit@1",
                input_tokens=10,
                output_tokens=5,
                latency_ms=ms,
                status=status,
            )
        )
    await db_session.flush()

    assert (await client.get("/api/v1/admin/ai", headers=user)).status_code == 403
    console = (await client.get("/api/v1/admin/ai", headers=boss)).json()
    fit = next(f for f in console["features"] if f["feature"] == "fit")
    assert (fit["calls"], fit["errors"], fit["prompt_version"]) == (3, 1, "fit@1")
    assert (fit["input_tokens"], fit["output_tokens"], fit["overridden"]) == (
        30,
        15,
        False,
    )
    assert fit["p95_latency_ms"] >= fit["avg_latency_ms"] > 0
    assert {f["feature"] for f in console["features"]} >= {
        "cv_extract",
        "fit",
        "letter",
        "coach",
    }

    url = "/api/v1/admin/ai/fit"
    bad = await client.put(
        url, headers=boss, json={"provider": "gemini", "model": "gpt-9"}
    )
    assert bad.status_code == 422
    assert (
        await client.put(
            url, headers=user, json={"provider": "gemini", "model": "gemini-3.7-flash"}
        )
    ).status_code == 403
    ok = await client.put(
        url, headers=boss, json={"provider": "gemini", "model": "gemini-3.7-flash"}
    )
    assert ok.status_code == 204
    effective = await overrides.effective_settings(base, db_session)
    assert effective.agents["fit"] == AgentLLM(
        provider="gemini", model="gemini-3.7-flash"
    )
    assert (
        base.agents["fit"].model != "gemini-3.7-flash"
    )  # config.yaml itself is untouched

    assert (await client.delete(url, headers=boss)).status_code == 204
    back = await overrides.effective_settings(base, db_session)
    assert back.agents["fit"] == base.agents["fit"]
    changes = (await client.get("/api/v1/admin/ai", headers=boss)).json()["changes"]
    assert [(c["feature"], c["new_value"]) for c in changes[:2]] == [
        ("fit", None),
        ("fit", "gemini/gemini-3.7-flash"),
    ]
    assert (await db_session.execute(select(overrides.AiSetting))).scalars().all() == []
    overrides.invalidate()


async def test_prod_never_accepts_an_override_to_a_vendor_that_is_not_set_up(
    db_session,
):
    import pytest

    from recruitai.ai import overrides
    from recruitai.config import ProviderModels
    from recruitai.core.errors import ValidationFailed

    models = {"anthropic": ProviderModels(fast="f", smart="s")}
    prod = get_settings().model_copy(
        update={"env": "prod", "qwen_model_name": "q", "provider_models": models}
    )
    assert set(overrides.allowed_models(prod)) == {"gemini"}
    keyed = prod.model_copy(update={"anthropic_api_key": "k"})
    assert overrides.allowed_models(keyed)["anthropic"] == ["f", "s"]
    # after a move an old choice of the vendor left behind no longer counts, key or not
    moved = keyed.model_copy(update={"ai_provider": "anthropic"})
    assert set(overrides.allowed_models(moved)) == {"anthropic"}
    with pytest.raises(ValidationFailed):
        await overrides.set_override(
            db_session,
            prod,
            feature="fit",
            provider="qwen",
            model="q",
            admin_user_id=None,
        )


async def test_a_failing_override_read_falls_back_to_config_and_does_not_break_the_session(
    db_session, monkeypatch
):
    from sqlalchemy import text

    from recruitai.ai import overrides
    from recruitai.config import get_settings as real_settings

    overrides.invalidate()

    def broken(*_a, **_k):
        raise RuntimeError("table missing")

    monkeypatch.setattr(overrides, "select", broken)
    settings = real_settings()

    effective = await overrides.effective_settings(settings, db_session)

    assert effective.agents == settings.agents  # config.yaml applies
    assert (
        await db_session.execute(text("SELECT 1"))
    ).scalar_one() == 1  # session still usable
    overrides.invalidate()
