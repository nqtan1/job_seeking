"""``core.queue_schema``: an existing queue follows the library (``schema --apply`` cannot do that)."""

from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from psycopg import sql
from sqlalchemy.engine import URL

from recruitai.core import queue_schema

DB = "recruitai_test_queue_schema"


@pytest.fixture
def conn(test_database_url: URL) -> Iterator[psycopg.Connection]:
    def dsn(database: str) -> str:
        url = test_database_url.set(drivername="postgresql", database=database)
        return url.render_as_string(hide_password=False)

    with psycopg.connect(dsn("postgres"), autocommit=True) as admin:
        drop = sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
            sql.Identifier(DB)
        )
        admin.execute(drop)
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(DB)))
        with psycopg.connect(dsn(DB), autocommit=True) as c:
            yield c
        admin.execute(drop)


def _release(tmp_path: Path, name: str, files: dict[str, str]) -> Path:
    """The library's ``sql`` folder of a later release: today's files and ``files``."""
    folder = tmp_path / name
    (folder / "migrations").mkdir(parents=True)
    (folder / "schema.sql").write_bytes((queue_schema.SQL / "schema.sql").read_bytes())
    for f in (queue_schema.SQL / "migrations").glob("*.sql"):
        (folder / "migrations" / f.name).write_bytes(f.read_bytes())
    for file, content in files.items():
        (folder / "migrations" / file).write_text(content)
    return folder


def _columns(conn: psycopg.Connection) -> set[str]:
    rows = conn.execute(
        "SELECT column_name FROM information_schema.columns "
        "WHERE table_name = 'procrastinate_jobs'"
    )
    return {r[0] for r in rows}


PRE, POST = "03.90.00_01_pre_a.sql", "03.90.00_50_post_a.sql"
ADD = "ALTER TABLE procrastinate_jobs ADD COLUMN {} int;"


def test_an_empty_database_gets_the_whole_schema_once(conn):
    assert queue_schema.upgrade(conn) == ["schema.sql"]
    assert queue_schema.upgrade(conn) == []


def test_a_queue_built_before_is_adopted_then_upgraded_in_two_deploys(conn, tmp_path):
    conn.execute((queue_schema.SQL / "schema.sql").read_bytes())  # ``schema --apply``
    assert queue_schema.upgrade(conn) == []

    later = _release(
        tmp_path, "later", {PRE: ADD.format("extra"), POST: ADD.format("last")}
    )
    assert queue_schema.upgrade(conn, later) == [PRE]
    assert "extra" in _columns(conn) and "last" not in _columns(conn)
    assert queue_schema.upgrade(conn, later) == [POST]
    assert "last" in _columns(conn)
    assert queue_schema.upgrade(conn, later) == []


def test_a_broken_file_stops_the_deploy_and_can_be_run_again(conn, tmp_path):
    queue_schema.upgrade(conn)
    broken = _release(tmp_path, "broken", {PRE: ADD.format("extra") + "SELECT nope;"})
    with pytest.raises(psycopg.Error):
        queue_schema.upgrade(conn, broken)
    assert "extra" not in _columns(conn)
    mended = _release(tmp_path, "mended", {PRE: ADD.format("extra")})
    assert queue_schema.upgrade(conn, mended) == [PRE]


def test_two_releases_at_once_are_refused(conn, tmp_path):
    queue_schema.upgrade(conn)
    both = _release(
        tmp_path,
        "both",
        {PRE: ADD.format("a"), POST: "SELECT 1;", "03.91.00_01_pre_b.sql": "SELECT 1;"},
    )
    with pytest.raises(RuntimeError, match="one after the other"):
        queue_schema.upgrade(conn, both)
    assert "a" not in _columns(conn)


def test_an_index_built_concurrently_goes_in_outside_a_transaction(conn, tmp_path):
    """As Procrastinate 3.12 ships it."""
    queue_schema.upgrade(conn)
    index = (
        "-- a comment; with a semicolon\n"
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS extra_idx ON procrastinate_jobs (lock);\n"
        "DROP INDEX CONCURRENTLY IF EXISTS never_there;\n"
    )
    later = _release(tmp_path, "later", {PRE: index})
    assert queue_schema.upgrade(conn, later) == [PRE]
    assert conn.execute("SELECT to_regclass('extra_idx')").fetchone() != (None,)
