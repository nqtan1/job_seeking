"""The daily AI quota holds under parallel requests (real connections, no shared session)."""

import asyncio
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from recruitai.ai.gateway import QuotaExceeded
from recruitai.ai.usage import (
    NO_LIMIT,
    check_quota,
    effective_token_quota,
    finish_call,
    raised_quota,
    reserve_call,
    tracked_call,
    used_today,
)
from recruitai.config import TokenWeights, get_settings
from recruitai.core.auth import CurrentUser
from recruitai.core.tenancy import OrgContext, get_org_context
from tests.fixtures.db import purge_tenant


async def test_parallel_reservations_never_exceed_the_quota(db_engine: AsyncEngine):
    async with db_engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        ctx = await get_org_context(
            CurrentUser(firebase_uid=f"uid-{uuid4().hex[:8]}", email="q@example.test"),
            session,
            x_org_id=None,
        )
        await session.close()

    async def one_request() -> str:
        async with db_engine.connect() as conn:
            session = AsyncSession(bind=conn, expire_on_commit=False)
            try:
                call_id = await reserve_call(
                    session,
                    org_id=ctx.org_id,
                    user_id=ctx.user_id,
                    feature="f",
                    model="m",
                    prompt_version="f@1",
                    quota=3,
                )
                await finish_call(
                    session,
                    call_id,
                    input_tokens=1,
                    output_tokens=1,
                    units=2,
                    latency_ms=1,
                    status="ok",
                )
                return "ok"
            except QuotaExceeded:
                return "quota"
            finally:
                await session.close()

    try:
        results = await asyncio.gather(*(one_request() for _ in range(8)))
        await _assert_quota_held(db_engine, ctx, results)
    finally:
        await purge_tenant(db_engine, org_id=ctx.org_id, user_id=ctx.user_id)


async def _assert_quota_held(
    db_engine: AsyncEngine, ctx: OrgContext, results: list[str]
) -> None:
    assert results.count("ok") == 3 and results.count("quota") == 5
    async with db_engine.connect() as verify:
        rows = (
            await verify.execute(
                text(
                    "SELECT count(*), min(status), max(status) FROM ai_calls "
                    "WHERE user_id = :u"
                ),
                {"u": ctx.user_id},
            )
        ).one()
    assert tuple(rows) == (
        3,
        "ok",
        "ok",
    )  # rejected requests leave no row; used ones are final


async def test_parallel_model_calls_can_share_one_session(db_engine: AsyncEngine):
    """Job extraction fans out per offer on the request's one session: the bookkeeping
    must not collide (an AsyncSession allows one operation at a time)."""
    async with db_engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        ctx = await get_org_context(
            CurrentUser(
                firebase_uid=f"uid-{uuid4().hex[:8]}",
                email="p@example.test",
                email_verified=True,
            ),
            session,
            x_org_id=None,
        )

        async def call() -> None:
            async with tracked_call(
                session,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
                feature="f@1",
                model="m",
                quota=50,
            ) as stats:
                await asyncio.sleep(0.01)  # the model call: runs in parallel
                stats.input_tokens = 1

        try:
            await asyncio.gather(*(call() for _ in range(10)))
            rows = (
                await session.execute(
                    text(
                        "SELECT count(*), min(status), max(status) FROM ai_calls "
                        "WHERE user_id = :u"
                    ),
                    {"u": ctx.user_id},
                )
            ).one()
            assert tuple(rows) == (10, "ok", "ok")
        finally:
            await session.close()
            await purge_tenant(db_engine, org_id=ctx.org_id, user_id=ctx.user_id)


async def test_an_unverified_email_gets_the_small_quota(db_engine: AsyncEngine):
    from recruitai.ai.usage import effective_quota
    from recruitai.modules.demo.service import USER_ID as demo_user

    small = get_settings().ai_daily_quota_unverified
    async with db_engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        uid = f"uid-{uuid4().hex[:8]}"
        ctx = await get_org_context(
            CurrentUser(firebase_uid=uid, email="u@example.test"),
            session,
            x_org_id=None,
        )
        try:
            assert (
                await effective_quota(session, user_id=ctx.user_id, quota=50) == small
            )
            assert await effective_quota(session, user_id=ctx.user_id, quota=2) == 2
            # a follow-up of a turn already started is never cut
            assert (
                await effective_quota(session, user_id=ctx.user_id, quota=NO_LIMIT)
                == NO_LIMIT
            )
            verified = CurrentUser(
                firebase_uid=uid, email="u@example.test", email_verified=True
            )
            await get_org_context(
                verified, session, x_org_id=None
            )  # synced from the token
            assert await effective_quota(session, user_id=ctx.user_id, quota=50) == 50
            demo = await effective_quota(session, user_id=demo_user, quota=200)
            assert demo == 200  # the public demo's system user keeps the demo cap
        finally:
            await session.close()
            await purge_tenant(db_engine, org_id=ctx.org_id, user_id=ctx.user_id)


async def test_token_limit_holds_under_parallel_calls_and_settles_to_real_use(
    db_engine: AsyncEngine, monkeypatch
):
    settings = get_settings()
    monkeypatch.setattr(settings, "ai_daily_tokens_per_user", 1_000)
    monkeypatch.setattr(settings, "ai_call_reserve_tokens", 400)
    monkeypatch.setattr(settings, "token_weights", {"default": TokenWeights(output=3)})
    async with db_engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        ctx = await get_org_context(
            CurrentUser(
                firebase_uid=f"uid-{uuid4().hex[:8]}",
                email="t@example.test",
                email_verified=True,
            ),
            session,
            x_org_id=None,
        )

        async def reserve(quota: int = 50) -> UUID:
            return await reserve_call(
                session,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
                feature="f",
                model="m",
                prompt_version="f@1",
                quota=quota,
            )

        try:
            # running calls hold 400 each: the 4th is refused before any has finished
            held = [await reserve() for _ in range(3)]
            with pytest.raises(QuotaExceeded):
                await reserve()
            # what they really used replaces the reservation, weights applied
            for call_id in held:
                await finish_call(
                    session,
                    call_id,
                    input_tokens=0,
                    output_tokens=0,
                    units=0,
                    latency_ms=1,
                    status="error",
                )
            assert await used_today(session, user_id=ctx.user_id) == (3, 0)
            async with tracked_call(
                session,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
                feature="f@1",
                model="m",
                quota=50,
            ) as meter:
                meter.count(input=700, output=100)
            assert await used_today(session, user_id=ctx.user_id) == (4, 1_000)
            with pytest.raises(QuotaExceeded):  # 4 of 50 calls, but the tokens are gone
                await reserve()
            with pytest.raises(QuotaExceeded):
                await check_quota(session, user_id=ctx.user_id, quota=50)
            await reserve(quota=NO_LIMIT)  # a started turn is never cut
        finally:
            await session.close()
            await purge_tenant(db_engine, org_id=ctx.org_id, user_id=ctx.user_id)


async def test_a_listed_verified_email_gets_the_high_limits(
    db_engine: AsyncEngine, monkeypatch
):
    settings = get_settings()
    uid = f"uid-{uuid4().hex[:8]}"
    monkeypatch.setattr(settings, "ai_high_limit_emails", ["Boss@Example.test"])
    monkeypatch.setattr(settings, "ai_daily_quota_global", 0)  # the platform is full
    async with db_engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)

        async def sign_in(*, verified: bool) -> OrgContext:
            user = CurrentUser(
                firebase_uid=uid, email="boss@example.test", email_verified=verified
            )
            return await get_org_context(user, session, x_org_id=None)

        ctx = await sign_in(verified=False)  # anyone can type someone else's address
        try:
            tokens = await effective_token_quota(session, user_id=ctx.user_id)
            assert tokens == settings.ai_daily_tokens_unverified
            await sign_in(verified=True)
            tokens = await effective_token_quota(session, user_id=ctx.user_id)
            assert tokens == settings.ai_high_limit_tokens
            high = settings.ai_high_limit_calls
            assert await raised_quota(session, user_id=ctx.user_id, quota=50) == high
            await reserve_call(
                session,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
                feature="f",
                model="m",
                prompt_version="f@1",
                quota=50,
            )
        finally:
            await session.close()
            await purge_tenant(db_engine, org_id=ctx.org_id, user_id=ctx.user_id)
