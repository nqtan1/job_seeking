"""The service's own database: a small pool, one transaction per ``org_tx`` with row-level security
bound to that org, and the numbered SQL migrations (``python -m rag.db``)."""

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg.rows import TupleRow
from psycopg_pool import AsyncConnectionPool

from rag.settings import Settings, get_settings

Conn = psycopg.AsyncConnection[TupleRow]
SQL_DIR = Path(__file__).parent / "sql"
_LOGIN_SCOPE = "https://www.googleapis.com/auth/sqlservice.login"


@lru_cache
def _login() -> Any:
    import google.auth

    return google.auth.default(scopes=[_LOGIN_SCOPE])[0]


def iam_password() -> str:
    """The service account's token, valid ~1 h, checked by Postgres only when connecting."""
    from google.auth.transport.requests import Request

    if not _login().valid:
        _login().refresh(Request())
    return str(_login().token)


class _IamConnection(psycopg.AsyncConnection[TupleRow]):
    @classmethod
    async def connect(cls, conninfo: str = "", **kwargs: Any) -> Any:
        kwargs["password"] = await asyncio.to_thread(iam_password)
        return await super().connect(conninfo, **kwargs)


def conninfo(settings: Settings) -> str:
    dsn = settings.database_url.replace("postgresql+psycopg://", "postgresql://", 1)
    options = "-c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000"
    extra = {"user": settings.db_iam_user} if settings.db_iam_user else {}
    return make_conninfo(
        dsn, application_name="recruitai-rag", options=options, **extra
    )


def create_pool(settings: Settings) -> AsyncConnectionPool[Conn]:
    return AsyncConnectionPool(
        conninfo(settings),
        connection_class=_IamConnection
        if settings.db_iam_auth
        else psycopg.AsyncConnection[TupleRow],
        min_size=0,
        max_size=settings.db_pool_size,
        check=AsyncConnectionPool.check_connection,
        open=False,
    )


@asynccontextmanager
async def org_tx(pool: AsyncConnectionPool[Conn], org: UUID) -> AsyncIterator[Conn]:
    """One transaction that sees only this org's rows. Never hold it across a model call."""
    async with pool.connection() as conn, conn.transaction():
        await conn.execute("SELECT set_config('app.org_id', %s, true)", [str(org)])
        yield conn


def migrate(settings: Settings, app_roles: list[str]) -> list[str]:
    """Apply the files of ``sql/`` that this database has not had, in order; then give the service's
    login data access (never DDL). Safe to run on every deploy."""
    dsn = conninfo(settings)
    if settings.db_iam_auth:
        dsn = make_conninfo(dsn, password=iam_password())
    done: list[str] = []
    with psycopg.connect(dsn) as conn:
        conn.execute("SELECT pg_advisory_xact_lock(78)")  # two deploys at once
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)"
        )
        applied = {n for (n,) in conn.execute("SELECT name FROM schema_migrations")}
        for file in sorted(SQL_DIR.glob("*.sql")):
            if file.name not in applied:
                conn.execute(file.read_bytes())
                conn.execute("INSERT INTO schema_migrations VALUES (%s)", [file.name])
                done.append(file.name)
        for role in app_roles:
            for grant in (
                "GRANT USAGE ON SCHEMA public TO {}",
                "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {}",
                "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {}",
            ):
                conn.execute(sql.SQL(grant).format(sql.Identifier(role)))
    return done


if __name__ == "__main__":
    roles = [r for r in os.environ.get("DB_APP_ROLES", "").split(",") if r]
    print("applied:", migrate(get_settings(), roles) or "nothing new")
