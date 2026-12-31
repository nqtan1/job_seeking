"""``ai_calls`` (ARCHITECTURE.md §4.3, §11.2): one row per LLM call, **metadata only**.

Never store prompt, CV, or letter content here: rows are kept 13 months for usage/cost
dashboards and per-user quotas (ADR 0009, ADR 0014). ``reserve_call``/``finish_call`` are used
by every adapter, the newer ones through ``Tenant``.
"""

import asyncio
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import UTC, datetime
from weakref import WeakKeyDictionary

import anyio
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    delete,
    false,
    func,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.ai.gateway import QuotaExceeded
from recruitai.ai.metering import Meter, units
from recruitai.config import Settings, get_settings
from recruitai.core.db import Base
from recruitai.core.errors import Forbidden
from recruitai.core.ids import new_id
from recruitai.modules.identity.models import User

NO_LIMIT = 1_000_000  # the "quota" of a follow-up call: counted, never refused
LISTEN, SPEAK = "voice_listen", "voice_speak"  # ADR 0091


class AiCall(Base):
    __tablename__ = "ai_calls"
    __table_args__ = (
        CheckConstraint("status IN ('ok', 'error')", name="status"),
        CheckConstraint("input_tokens >= 0 AND output_tokens >= 0", name="tokens"),
        CheckConstraint("latency_ms >= 0", name="latency"),
        CheckConstraint("units >= 0 AND cached_tokens >= 0", name="units"),
        Index("ix_ai_calls_org_id_created_at", "org_id", "created_at"),
        # The daily quota counts a user's calls since midnight on EVERY model call.
        Index("ix_ai_calls_user_id_created_at", "user_id", "created_at"),
        # The global daily cap counts every call since midnight.
        Index("ix_ai_calls_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # Needed for per-user quotas (ADR 0009). Kept (NULL) if the user is deleted: metadata only.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    feature: Mapped[str] = mapped_column(String, nullable=False)
    model: Mapped[str] = mapped_column(String, nullable=False)
    prompt_version: Mapped[str] = mapped_column(String, nullable=False)
    input_tokens: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    output_tokens: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    cached_tokens: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    # What the call weighs against the token limits, fixed when it ran (ADR 0068).
    units: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    # The provider counted nothing (or the call never finished): our estimate.
    estimated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=false()
    )
    latency_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


# Voice has its own daily limits, in the tokens of what is bounded: (setting, what it counts).
_VOICE_LIMITS = {
    LISTEN: ("voice_daily_listen_tokens", AiCall.input_tokens),
    SPEAK: ("voice_daily_speak_tokens", AiCall.output_tokens),
}
_VOICE_RESERVE = 3_000  # held while a voice call runs: two minutes of sound


def _today_start() -> datetime:
    today = datetime.now(UTC).date()
    return datetime.combine(today, datetime.min.time(), tzinfo=UTC)


async def used_today(
    session: AsyncSession, *, user_id: uuid.UUID | None = None
) -> tuple[int, int]:
    """(calls, token units) of one user, or (no ``user_id``) everyone. "Today" is UTC midnight,
    matching ``created_at``'s timezone. Calls still running count their reservation. Voice calls
    weigh their units but are not in the number of calls (ADR 0091)."""
    query = select(
        func.count(AiCall.id).filter(AiCall.feature.not_in(_VOICE_LIMITS)),
        func.coalesce(func.sum(AiCall.units), 0),
    ).where(AiCall.created_at >= _today_start())
    if user_id is not None:
        query = query.where(AiCall.user_id == user_id)
    calls, spent = (await session.execute(query)).one()
    return int(calls), int(spent)


async def count_calls_today(
    session: AsyncSession, *, user_id: uuid.UUID | None = None
) -> int:
    return (await used_today(session, user_id=user_id))[0]


async def _standing(session: AsyncSession, user_id: uuid.UUID) -> tuple[bool, bool]:
    """(verified, on the high-limit list). The list counts verified addresses only: anyone can
    sign up with someone else's."""
    row = (
        await session.execute(
            select(
                User.email,
                User.email_verified,
                User.firebase_uid.startswith("system:"),
            ).where(User.id == user_id)
        )
    ).one_or_none()
    if row is None:
        return False, False
    email, verified, system = row
    listed = {e.lower() for e in get_settings().ai_high_limit_emails}
    # a system user (the public demo, ``system:demo``) never signs in: its own cap applies
    return verified or system, verified and email.lower() in listed


async def raised_quota(session: AsyncSession, *, user_id: uuid.UUID, quota: int) -> int:
    """``quota``, or the higher call limit for a listed user (planners that budget ahead)."""
    _, high = await _standing(session, user_id)
    return max(quota, get_settings().ai_high_limit_calls) if high else quota


async def effective_quota(
    session: AsyncSession, *, user_id: uuid.UUID, quota: int
) -> int:
    """The daily call quota that applies to this user: an unverified e-mail gets at most
    ``ai_daily_quota_unverified`` calls (throwaway accounts can't farm the per-user quota)."""
    if quota >= NO_LIMIT:
        return quota
    verified, high = await _standing(session, user_id)
    if high:
        return max(quota, get_settings().ai_high_limit_calls)
    if verified:
        return quota
    return min(quota, get_settings().ai_daily_quota_unverified)


async def effective_token_quota(session: AsyncSession, *, user_id: uuid.UUID) -> int:
    """The same rule for the daily token units."""
    settings = get_settings()
    verified, high = await _standing(session, user_id)
    if high:
        return settings.ai_high_limit_tokens
    if verified:
        return settings.ai_daily_tokens_per_user
    return min(settings.ai_daily_tokens_per_user, settings.ai_daily_tokens_unverified)


async def _used_up(session: AsyncSession, *, user_id: uuid.UUID, quota: int) -> bool:
    calls, spent = await used_today(session, user_id=user_id)
    return calls >= await effective_quota(
        session, user_id=user_id, quota=quota
    ) or spent >= await effective_token_quota(session, user_id=user_id)


async def _platform_used_up(session: AsyncSession) -> bool:
    settings = get_settings()
    calls, spent = await used_today(session)
    return (
        calls >= settings.ai_daily_quota_global
        or spent >= settings.ai_daily_tokens_global
    )


async def _voice_used_up(
    session: AsyncSession, *, user_id: uuid.UUID, feature: str
) -> bool:
    """A voice call: the shared token budgets and its own daily limit, never the number of calls."""
    verified, high = await _standing(session, user_id)
    if not verified:
        await session.rollback()
        raise Forbidden(
            "Confirm your e-mail address to use voice.", code="email_unverified"
        )
    _, spent = await used_today(session, user_id=user_id)
    if spent >= await effective_token_quota(session, user_id=user_id):
        return True
    if high:
        return False
    settings = get_settings()
    if (await used_today(session))[1] >= settings.ai_daily_tokens_global:
        return True
    limit, column = _VOICE_LIMITS[feature]
    used = await session.scalar(
        select(func.coalesce(func.sum(column), 0)).where(
            AiCall.user_id == user_id,
            AiCall.feature == feature,
            AiCall.created_at >= _today_start(),
        )
    )
    return int(used or 0) >= int(getattr(settings, limit))


async def check_quota(session: AsyncSession, *, user_id: uuid.UUID, quota: int) -> None:
    """Refuse up front (``QuotaExceeded``) work a task would run later, when today's calls or
    tokens are already used up. ``reserve_call`` still decides for each call."""
    if await _used_up(session, user_id=user_id, quota=quota):
        raise QuotaExceeded()


async def reserve_call(
    session: AsyncSession,
    *,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    feature: str,
    model: str,
    prompt_version: str,
    quota: int,
) -> uuid.UUID:
    """Enforce the daily limits *and* count this call atomically, before the model runs.

    A per-user advisory lock serializes check + insert, so N parallel requests at the limit
    can't all pass (the old check-then-record let them). The placeholder row holds
    ``ai_call_reserve_tokens`` and ``status='error'``: if the process dies mid-call it stays
    counted, which is the safe side for cost. ``finish_call`` fills in the real outcome.
    Commits, which also releases the lock and keeps a transaction from sitting idle during the
    model call. ``quota >= NO_LIMIT`` (a follow-up of a started turn) is never refused.
    A voice feature has its own rules and ignores ``quota`` (``_voice_used_up``)."""
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(str(user_id), 0)))
    )
    if feature in _VOICE_LIMITS:
        refused = await _voice_used_up(session, user_id=user_id, feature=feature)
    else:
        refused = quota < NO_LIMIT and (
            (
                not (await _standing(session, user_id))[1]
                and await _platform_used_up(session)
            )
            or await _used_up(session, user_id=user_id, quota=quota)
        )
    if refused:
        await session.rollback()
        raise QuotaExceeded()
    held = _VOICE_RESERVE  # calls made side by side see each other
    call = AiCall(
        org_id=org_id,
        user_id=user_id,
        feature=feature,
        model=model,
        prompt_version=prompt_version,
        input_tokens=held if feature == LISTEN else 0,
        output_tokens=held if feature == SPEAK else 0,
        units=get_settings().ai_call_reserve_tokens,
        estimated=True,
        latency_ms=0,
        status="error",
    )
    session.add(call)
    await session.flush()
    call_id = call.id
    await session.commit()
    return call_id


async def finish_call(
    session: AsyncSession,
    call_id: uuid.UUID,
    *,
    input_tokens: int,
    output_tokens: int,
    units: int,
    latency_ms: int,
    status: str,
    cached_tokens: int = 0,
    estimated: bool = False,
    model: str | None = None,
) -> None:
    """Record the outcome (metadata only, never prompt/response content). Commits
    immediately: the call happened whether or not the caller's transaction later rolls back."""
    await session.execute(
        update(AiCall)
        .where(AiCall.id == call_id)
        .values(
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cached_tokens=cached_tokens,
            units=units,
            estimated=estimated,
            latency_ms=latency_ms,
            status=status,
            **({"model": model} if model else {}),
        )
    )
    await session.commit()


async def export_rows(session: AsyncSession, *, org_id: uuid.UUID) -> list[AiCall]:
    """The org's usage records (metadata only: tokens, model, latency), for the data export."""
    rows = await session.execute(
        select(AiCall).where(AiCall.org_id == org_id).order_by(AiCall.created_at)
    )
    return list(rows.scalars())


async def recent_for_org(
    session: AsyncSession, *, org_id: uuid.UUID, limit: int = 50
) -> list[AiCall]:
    """The org's latest calls for the user's own "what was sent to the AI" view: metadata only."""
    rows = await session.execute(
        select(AiCall)
        .where(AiCall.org_id == org_id)
        .order_by(AiCall.created_at.desc())
        .limit(limit)
    )
    return list(rows.scalars())


async def delete_older_than(session: AsyncSession, *, cutoff: datetime) -> int:
    """Retention sweep: usage records older than ``cutoff`` (13 months, §11.2)."""
    result = await session.execute(delete(AiCall).where(AiCall.created_at < cutoff))
    return result.rowcount or 0  # type: ignore[attr-defined]  # a DML result always has rowcount


# An AsyncSession runs one operation at a time. Callers may run several model calls in
# parallel on the request's session (job extraction fans out per offer), so the short
# bookkeeping around each call (reserve, finish) takes this per-session lock; the model calls
# themselves, the slow part, stay parallel.
_session_locks: WeakKeyDictionary[AsyncSession, asyncio.Lock] = WeakKeyDictionary()


def _lock_for(session: AsyncSession) -> asyncio.Lock:
    lock = _session_locks.get(session)
    if lock is None:
        lock = _session_locks[session] = asyncio.Lock()
    return lock


@asynccontextmanager
async def tracked_call(
    session: AsyncSession,
    *,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    feature: str,
    model: str,
    quota: int,
) -> AsyncIterator[Meter]:
    """Everything a model call owes the platform, in one place: reserve quota (raises
    ``QuotaExceeded`` before the model is touched), time the call, and record the outcome in
    ``ai_calls``. The status is ``ok`` only if the body ran to the end without raising; an
    exception, a cancellation or a closed stream is recorded as ``error``, and the ``finally``
    runs on all of them. ``feature`` is the versioned id (``cv_extract@2``): the part before
    ``@`` is stored as the groupable feature, the whole as ``prompt_version``."""
    async with _lock_for(session):
        call_id = await reserve_call(
            session,
            org_id=org_id,
            user_id=user_id,
            feature=feature.split("@", 1)[0],
            model=model,
            prompt_version=feature,
            quota=quota,
        )
    meter = Meter()
    started = time.perf_counter()
    status, left = "error", False
    try:
        yield meter
        status = "ok"
    except (asyncio.CancelledError, GeneratorExit):
        left = True
        raise
    finally:
        # Shielded: a client that leaves a stream cancels this task's whole scope, and the row
        # must still say what the call cost.
        with anyio.CancelScope(shield=True):
            estimated = meter.settle(ok=status == "ok", left=left)
            async with _lock_for(session):
                await finish_call(
                    session,
                    call_id,
                    input_tokens=meter.input_tokens,
                    output_tokens=meter.output_tokens,
                    cached_tokens=meter.cached_tokens,
                    estimated=estimated,
                    model=meter.model,
                    units=0
                    if meter.own
                    else units(
                        get_settings().token_weights,
                        meter.model or model,
                        input=meter.input_tokens,
                        output=meter.output_tokens,
                        cached=meter.cached_tokens,
                    ),
                    latency_ms=int((time.perf_counter() - started) * 1000),
                    status=status,
                )


class Tenant[C]:
    """An adapter bound to one request's tenant: the gateway protocol carries no ``org_id`` or
    ``user_id``, so quota and ``ai_calls`` attribution live here."""

    def __init__(
        self,
        *,
        client: C,
        settings: Settings,
        db: AsyncSession,
        org_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> None:
        self._client = client
        self._settings = settings
        self._db = db
        self._org_id = org_id
        self._user_id = user_id

    def _tracked(
        self, feature: str, model: str, *, continuation: bool = False
    ) -> AbstractAsyncContextManager[Meter]:
        return tracked_call(
            self._db,
            org_id=self._org_id,
            user_id=self._user_id,
            feature=feature,
            model=model,
            # A follow-up call of a turn the user already started is counted, not refused.
            quota=NO_LIMIT if continuation else self._settings.ai_daily_quota_per_user,
        )


async def usage_since(
    session: AsyncSession, *, since: datetime
) -> list[tuple[str, int, int, int, int]]:
    """Platform usage per feature since ``since``: (feature, calls, errors, input, output)
    tokens. Counts only: no prompts, no user content."""
    rows = await session.execute(
        select(
            AiCall.feature,
            func.count(),
            func.count().filter(AiCall.status == "error"),
            func.coalesce(func.sum(AiCall.input_tokens), 0),
            func.coalesce(func.sum(AiCall.output_tokens), 0),
        )
        .where(AiCall.created_at >= since)
        .group_by(AiCall.feature)
        .order_by(AiCall.feature)
    )
    return [(f, int(c), int(e), int(i), int(o)) for f, c, e, i, o in rows.all()]


async def feature_stats(
    session: AsyncSession, *, since: datetime
) -> dict[str, dict[str, object]]:
    """Per feature since ``since``: calls, errors, average and p95 latency, tokens, and the
    prompt version of the most recent call. Counts and timings only, no content."""
    rows = await session.execute(
        select(
            AiCall.feature,
            func.count(),
            func.count().filter(AiCall.status == "error"),
            func.coalesce(func.avg(AiCall.latency_ms), 0),
            func.coalesce(
                func.percentile_cont(0.95).within_group(AiCall.latency_ms), 0
            ),
            func.coalesce(func.sum(AiCall.input_tokens), 0),
            func.coalesce(func.sum(AiCall.output_tokens), 0),
        )
        .where(AiCall.created_at >= since)
        .group_by(AiCall.feature)
    )
    stats: dict[str, dict[str, object]] = {
        feature: {
            "calls": int(calls),
            "errors": int(errors),
            "avg_latency_ms": int(avg),
            "p95_latency_ms": int(p95),
            "input_tokens": int(tin),
            "output_tokens": int(tout),
        }
        for feature, calls, errors, avg, p95, tin, tout in rows.all()
    }
    last = await session.execute(
        select(AiCall.feature, AiCall.prompt_version)
        .where(AiCall.created_at >= since)
        .ext(distinct_on(AiCall.feature))
        .order_by(AiCall.feature, AiCall.created_at.desc())
    )
    for feature, prompt_version in last.all():
        stats[feature]["prompt_version"] = prompt_version
    return stats
