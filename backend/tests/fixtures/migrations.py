"""Alembic helpers for tests. Migrations run through the real Alembic API against
TEST_DATABASE_URL; the round-trip tests use their own throwaway database."""

import importlib.util
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from alembic.config import Config
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from psycopg import sql
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from alembic import command
from tests.app_role import APP_ROLE

ROOT = Path(__file__).resolve().parents[2]


def alembic_config(url: URL) -> Config:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", url.render_as_string(hide_password=False).replace("%", "%%")
    )
    cfg.attributes["skip_logging"] = True
    return cfg


@pytest.fixture(scope="session")
def migrated_test_db(test_database_url: URL) -> URL:
    """The shared test database, rebuilt from scratch with ``alembic upgrade head`` every
    session, so tests can never pass against a stale schema left over from an older migration."""
    with psycopg.connect(
        test_database_url.set(drivername="postgresql").render_as_string(
            hide_password=False
        ),
        autocommit=True,
    ) as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
    command.upgrade(alembic_config(test_database_url), "head")
    _as_deployed(test_database_url)
    return test_database_url


# Tables about to get row-level security (ADR 0055): the tests already run with it, so a query that
# forgets its org fails here, not in production. The migration that turns it on takes its table out.
RLS_NEXT = ("candidate_profiles", "documents", "letters", "messages")


def _as_deployed(url: URL) -> None:
    """The role the tests query as: like the API's and the worker's, it owns nothing and policies
    apply to it. A superuser skips them, and with that every mistake they would catch."""
    spec = importlib.util.spec_from_file_location("rls", ROOT / "alembic" / "rls.py")
    assert spec and spec.loader
    rls = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rls)
    engine = create_engine(url, poolclass=NullPool)
    with engine.begin() as conn:
        op = Operations(MigrationContext.configure(conn))
        for table in RLS_NEXT:
            rls.enable_rls(op, table)
        for sql in (
            (
                f"DO $$ BEGIN CREATE ROLE {APP_ROLE}; "
                "EXCEPTION WHEN duplicate_object THEN NULL; END $$"
            ),
            f"ALTER ROLE {APP_ROLE} NOSUPERUSER LOGIN PASSWORD '{APP_ROLE}'",
            f"GRANT USAGE ON SCHEMA public TO {APP_ROLE}",
            f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {APP_ROLE}",
            f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {APP_ROLE}",
            # the queue's tables come later (``task_app``)
            f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO {APP_ROLE}",
            f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO {APP_ROLE}",
        ):
            conn.exec_driver_sql(sql)
    engine.dispose()


@pytest.fixture
def scratch_migration_db(test_database_url: URL) -> Iterator[URL]:
    """An empty database that only one test uses, for up/down round trips."""
    admin = test_database_url.set(drivername="postgresql", database="postgres")
    # named after this run's test database, so parallel runs (private DBs) never share it
    name = f"{test_database_url.database}_migrations"
    scratch = test_database_url.set(database=name)
    with psycopg.connect(
        admin.render_as_string(hide_password=False), autocommit=True
    ) as conn:
        conn.execute(
            sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
                sql.Identifier(name)
            )
        )
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    yield scratch
    with psycopg.connect(
        admin.render_as_string(hide_password=False), autocommit=True
    ) as conn:
        conn.execute(
            sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
                sql.Identifier(name)
            )
        )
