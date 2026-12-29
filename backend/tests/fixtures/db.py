"""Database fixtures. One strategy: TEST_DATABASE_URL (compose Postgres locally, a service
container in CI). Each test runs in a transaction that is rolled back at teardown, even if
the code under test calls ``commit()`` (SAVEPOINT join mode)."""

import os
import sys
from collections.abc import AsyncIterator, Awaitable
from pathlib import Path
from types import FrameType
from typing import Any

import psycopg
import pytest
from psycopg import sql
from sqlalchemy import text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncEngine,
    AsyncSession,
    create_async_engine,
)
from sqlalchemy.pool import NullPool

from tests.app_role import APP_ROLE

DEFAULT_TEST_URL = (
    "postgresql+psycopg://postgres:postgres@localhost:5432/recruitai_test"
)


def _test_url() -> URL:
    url = make_url(os.environ.get("TEST_DATABASE_URL", DEFAULT_TEST_URL))
    name = url.database or ""
    if "test" not in name:
        raise RuntimeError(
            f"refusing to run tests on database {name!r}: name must contain 'test'"
        )
    return url


@pytest.fixture(scope="session")
def test_database_url() -> URL:
    """Validated test URL; creates the database if it does not exist yet."""
    url = _test_url()
    admin = url.set(drivername="postgresql", database="postgres")
    with psycopg.connect(
        admin.render_as_string(hide_password=False), autocommit=True
    ) as conn:
        exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (url.database,)
        )
        if exists.fetchone() is None:
            conn.execute(
                sql.SQL("CREATE DATABASE {}").format(sql.Identifier(url.database or ""))
            )
    return url


@pytest.fixture
async def db_engine(migrated_test_db: URL) -> AsyncIterator[AsyncEngine]:
    """Connected as the deployed app is: a role that owns nothing, so row-level security applies."""
    engine = create_async_engine(
        migrated_test_db,
        poolclass=NullPool,
        connect_args={"options": f"-c role={APP_ROLE}"},
    )
    yield engine
    await engine.dispose()


async def as_owner(db: AsyncSession | AsyncConnection) -> None:
    """The rest of the transaction as the superuser, policies off, whoever asks: for a connection of
    its own that looks at what was committed, or a test of what the tables themselves refuse."""
    if isinstance(db, SharedSession):
        db.role_fixed = True
    await db.execute(text("SET LOCAL ROLE NONE"))


async def as_app(db: AsyncSession) -> None:
    """The rest of the transaction as the app's role, the test's own statements too: for a test of
    row-level security itself."""
    if isinstance(db, SharedSession):
        db.role_fixed = True
    await db.execute(text(f"SET LOCAL ROLE {APP_ROLE}"))


_TESTS = str(Path(__file__).parents[1])


class SharedSession(AsyncSession):
    """The one session a test shares with the app. What the app asks runs as the app's role; what the
    test itself asks (the caller's file is under ``tests/``) runs as the superuser. Otherwise "nothing
    is left" would hold for any table with row-level security: with no org bound it looks empty."""

    role_fixed = False

    async def _run[R](self, caller: FrameType | None, ask: Awaitable[R]) -> R:
        mine = caller is not None and caller.f_code.co_filename.startswith(_TESTS)
        if not mine or self.role_fixed:
            return await ask
        await super().execute(text("SET LOCAL ROLE NONE"))
        result = await ask
        if self.in_transaction():
            await super().execute(text(f"SET LOCAL ROLE {APP_ROLE}"))
        return result  # after an error the rollback puts the role back

    async def execute(self, *args: Any, **kwargs: Any) -> Any:
        return await self._run(sys._getframe(1), super().execute(*args, **kwargs))

    async def scalar(self, *args: Any, **kwargs: Any) -> Any:
        return await self._run(sys._getframe(1), super().scalar(*args, **kwargs))

    async def scalars(self, *args: Any, **kwargs: Any) -> Any:
        return await self._run(sys._getframe(1), super().scalars(*args, **kwargs))

    async def get(self, *args: Any, **kwargs: Any) -> Any:
        return await self._run(sys._getframe(1), super().get(*args, **kwargs))

    async def refresh(self, *args: Any, **kwargs: Any) -> None:
        await self._run(sys._getframe(1), super().refresh(*args, **kwargs))

    async def flush(self, *args: Any, **kwargs: Any) -> None:
        await self._run(sys._getframe(1), super().flush(*args, **kwargs))

    async def commit(self) -> None:
        await self._run(sys._getframe(1), super().commit())


@pytest.fixture
async def db_session(db_engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    async with db_engine.connect() as conn:
        outer = await conn.begin()
        session = SharedSession(
            bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False
        )
        try:
            yield session
        finally:
            await session.close()
            await outer.rollback()


async def purge_tenant(engine: AsyncEngine, *, org_id: object, user_id: object) -> None:
    """Delete a tenant a test committed for real (concurrency tests can't use the rolled-back
    ``db_session``). Other tests count rows globally, so leftovers would break them."""
    async with engine.begin() as conn:
        await conn.execute(
            text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
        )
        await conn.execute(text("DELETE FROM users WHERE id = :u"), {"u": user_id})
