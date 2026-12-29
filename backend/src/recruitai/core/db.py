"""Async SQLAlchemy engine, declarative ``Base`` and the per-request session dependency.

Transactions are explicit: ``get_db()`` never commits. A service that wants its writes
kept calls ``await session.commit()``; anything else is rolled back when the session
closes. This keeps "business write + task enqueue" boundaries visible in the service.
"""

import logging
from collections.abc import AsyncIterator
from typing import Any, cast
from uuid import UUID

import google.auth
import google.auth.credentials
from sqlalchemy import CursorResult, MetaData, Result, event, func, select, text
from sqlalchemy.engine import URL, Engine, make_url
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, Session, SessionTransaction

from recruitai.config import Settings

# Deterministic constraint names keep Alembic autogenerate and later migrations stable.
NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


_IAM_LOGIN_SCOPE = "https://www.googleapis.com/auth/sqlservice.login"
_credentials: google.auth.credentials.Credentials | None = None


def iam_password() -> str:
    """Access token of the runtime service account, used as the Postgres password (ADR 0028).
    Valid ~1 h and checked only at connect time, so the pool needs nothing but a fresh value
    per new connection. Blocking HTTP (rare: one refresh per hour per process)."""
    global _credentials
    from google.auth.transport.requests import Request  # lazy: only IAM logins need it

    if _credentials is None:
        _credentials, _ = google.auth.default(scopes=[_IAM_LOGIN_SCOPE])
    if not _credentials.valid:
        _credentials.refresh(Request())  # type: ignore[no-untyped-call]
    return str(_credentials.token)


def database_url(settings: Settings) -> URL:
    """The validated ``postgresql+psycopg`` URL; with IAM auth the user is ``db_iam_user`` and
    any password in the secret is dropped (the token is injected per connection)."""
    url = make_url(settings.database_url)
    if url.drivername == "postgresql":
        url = url.set(drivername="postgresql+psycopg")
    if url.drivername != "postgresql+psycopg":
        raise ValueError(
            "DATABASE_URL must use the psycopg driver (postgresql+psycopg://)"
        )
    if settings.db_iam_auth:
        # URL.set(password=None) means "unchanged"; _replace really clears it.
        url = url.set(username=settings.db_iam_user or url.username)._replace(
            password=None
        )
    return url


def use_iam_password(engine: Engine) -> None:
    """Make every new connection of this (sync) engine log in with a fresh IAM token."""

    @event.listens_for(engine, "do_connect")
    def _inject(_dialect: object, _rec: object, _cargs: object, cparams: dict) -> None:  # type: ignore[type-arg]
        cparams["password"] = iam_password()


def create_engine(
    settings: Settings, *, application_name: str = "recruitai-api"
) -> AsyncEngine:
    """Build the engine on the psycopg (v3) async driver (ADR 0017)."""
    url = database_url(settings)
    options = (
        f"-c statement_timeout={settings.db_statement_timeout_ms} "
        f"-c idle_in_transaction_session_timeout={settings.db_idle_in_transaction_timeout_ms}"
    )
    engine = create_async_engine(
        url,
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_timeout=settings.db_pool_timeout_s,
        pool_recycle=settings.db_pool_recycle_s,
        pool_pre_ping=True,
        connect_args={"options": options, "application_name": application_name},
    )
    if settings.db_iam_auth:
        use_iam_password(engine.sync_engine)
    return engine


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def init_db(settings: Settings) -> None:
    """Create the process-wide engine. Called from the app lifespan, not at import."""
    global _engine, _session_factory
    _engine = create_engine(settings)
    _session_factory = create_session_factory(_engine)


def ensure_db(settings: Settings) -> None:
    """For a worker job that needs ``new_session`` or a shared rate limit: the worker process has no
    app lifespan to call ``init_db``."""
    if _session_factory is None:
        init_db(settings)


async def close_db() -> None:
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _session_factory = None


async def warm_up() -> None:
    """Open (and return to the pool) one connection so the first real request does not pay for
    it. Never raises: a failure here just means the request connects itself."""
    if _session_factory is None:
        return
    try:
        async with _session_factory() as session:
            await session.execute(select(1))
    except Exception:  # noqa: BLE001 - best effort, the request path reports real errors
        logging.getLogger(__name__).warning("db_warm_up_failed")


async def get_db() -> AsyncIterator[AsyncSession]:
    """Session-per-request dependency. Does not commit; see the module docstring."""
    async with new_session() as session:
        yield session


def new_session() -> AsyncSession:
    """A session besides the request's own, for work done at the same time as it. The caller closes
    it (``async with``) and binds its org (``bind_org``)."""
    if _session_factory is None:
        raise RuntimeError("database not initialised (init_db was not called)")
    return _session_factory()


# Row-level security (ADR 0055): policies read ``app.org_id`` / ``app.bypass``. A setting made with
# ``set_config(..., true)`` lives only until the transaction ends, so the session remembers it in
# ``session.info`` and every new transaction of that session sets it again.
# ``_APPLIED`` keeps, per key, the last value set and the transaction that set it: a repeat of the
# same value is skipped only while that transaction is still active (a rolled-back savepoint undoes
# its setting, and an ended transaction takes it away).
_RLS_SETTINGS = {"org_id": "app.org_id", "bypass": "app.bypass"}
_APPLIED = "rls_applied"
_SET_CONFIG = text("SELECT set_config(:name, :value, true)")


@event.listens_for(Session, "after_begin")
def _apply_rls_settings(
    session: Session, tx: SessionTransaction, connection: Any
) -> None:
    for key, setting in _RLS_SETTINGS.items():
        if key in session.info:
            connection.execute(
                _SET_CONFIG, {"name": setting, "value": session.info[key]}
            )
            session.info.setdefault(_APPLIED, {})[key] = (tx, session.info[key])


async def _remember(session: AsyncSession, key: str, value: str) -> None:
    session.info[key] = value
    await session.connection()  # a transaction that starts here sets it in after_begin
    tx, applied = session.info.get(_APPLIED, {}).get(key, (None, None))
    if applied == value and tx is not None and tx.is_active:
        return
    sync = session.sync_session
    current = sync.get_nested_transaction() or sync.get_transaction()
    await session.execute(_SET_CONFIG, {"name": _RLS_SETTINGS[key], "value": value})
    session.info.setdefault(_APPLIED, {})[key] = (current, value)


async def bind_org(session: AsyncSession, org_id: UUID) -> None:
    """Scope this session to one organization for row-level security: call it once, where the
    org is known (API dependency, task entry). It also covers the transactions after a commit."""
    await _remember(session, "org_id", str(org_id))


def scope_org(session: AsyncSession, org_id: UUID) -> None:
    """``bind_org`` for a session between two transactions: it opens none, so a request that goes on
    to wait for something else (a job board, a model) holds no connection meanwhile."""
    if session.in_transaction():
        raise RuntimeError("a transaction is open: use bind_org")
    session.info["org_id"] = str(org_id)


async def bypass_rls(session: AsyncSession) -> None:
    """Platform sweeps that must cross organizations. Only ``modules/privacy`` may call it
    (a test scans the source)."""
    await _remember(session, "bypass", "on")


async def end_bypass_rls(session: AsyncSession) -> None:
    """The cross-org read is done: what follows (per-org writes) runs under ``bind_org`` only."""
    await _remember(session, "bypass", "off")


async def count_rows(session: AsyncSession, model: type[Base]) -> int:
    """Row count of a whole table, for platform statistics (admin only, never per tenant). It lifts
    row-level security for this one number: without that, a protected table counts as empty."""
    before = session.info.get("bypass", "off")
    await bypass_rls(session)
    count = await session.execute(select(func.count()).select_from(model))
    await _remember(session, "bypass", before)
    return count.scalar_one()


def rows_affected(result: Result[Any]) -> int:
    """Rows an UPDATE/DELETE changed (``rowcount`` lives on CursorResult; execute() is typed Result)."""
    return cast("CursorResult[Any]", result).rowcount
