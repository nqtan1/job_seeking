"""Procrastinate's own tables, brought to the installed version: ``python -m
recruitai.core.queue_schema``. The migrate job runs it on every deploy (through ``core.db_grants``).

``procrastinate schema --apply`` only builds an empty database: on an existing one it fails and changes
nothing, and a newer library then finds no job type or function of its own. The library ships its changes
as numbered SQL files in two kinds: ``pre`` ones go in before its new code runs, ``post`` ones only once no
old code runs any more. So a ``post`` file waits here for the next deploy, which also keeps the release
before it usable for a rollback. ``procrastinate_applied_migrations`` remembers what was done.
"""

import re
from datetime import datetime
from pathlib import Path

import procrastinate
import psycopg

from recruitai.config import Settings
from recruitai.core.db import database_url, iam_password

SQL = Path(procrastinate.__file__).parent / "sql"
# Databases older than this module were built by ``schema --apply`` of 3.10 and hold all of its files.
BASELINE = (3, 10)

_TABLE = """CREATE TABLE IF NOT EXISTS procrastinate_applied_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz  -- null: a "post" file waiting for the next deploy
)"""


def _version(name: str) -> tuple[int, int]:
    major, minor, _ = name.split(".", 2)
    return int(major), int(minor)


def _is_post(name: str) -> bool:
    """``03.12.00_50_post_x.sql``: the library numbers its "post" files from 50."""
    return int(name.split("_")[1]) >= 50


def _apply(conn: psycopg.Connection, name: str, content: str) -> None:
    code = re.sub(r"--[^\n]*", "", content)
    if concurrent := re.search(r"\bCONCURRENTLY\b", code, re.IGNORECASE):
        # Postgres refuses these inside a transaction, and several statements sent together are one.
        if "$$" in code:
            raise RuntimeError(f"{name}: cannot be split into statements")
        for statement in filter(str.strip, code.split(";")):
            conn.execute(statement.encode())
    with conn.transaction():
        if not concurrent:
            conn.execute(content.encode())
        conn.execute(
            "INSERT INTO procrastinate_applied_migrations VALUES (%s, now()) "
            "ON CONFLICT (name) DO UPDATE SET applied_at = now()",
            (name,),
        )


def upgrade(conn: psycopg.Connection, folder: Path = SQL) -> list[str]:
    """What was applied, in order. Needs an autocommit connection: each file is its own transaction
    (but for ``CONCURRENTLY``), so a failed one leaves the ones before it recorded and can be run again."""
    files = {f.name: f for f in sorted((folder / "migrations").glob("*.sql"))}
    known_before = conn.execute(
        "SELECT to_regclass('procrastinate_applied_migrations')"
    ).fetchone()
    has_queue = conn.execute("SELECT to_regclass('procrastinate_jobs')").fetchone()
    done: list[str] = []

    if known_before == (None,):
        with conn.transaction():
            if fresh := has_queue == (None,):
                conn.execute((folder / "schema.sql").read_bytes())
                done.append("schema.sql")
            conn.execute(_TABLE)
            for name in files:
                if fresh or _version(name) <= BASELINE:
                    conn.execute(
                        "INSERT INTO procrastinate_applied_migrations VALUES (%s, now())",
                        (name,),
                    )

    seen: dict[str, datetime | None] = dict(
        conn.execute(
            "SELECT name, applied_at FROM procrastinate_applied_migrations"
        ).fetchall()
    )
    waiting = sorted(n for n, at in seen.items() if at is None and n in files)
    new = [n for n in files if n not in seen]
    first_post = next((i for i, n in enumerate(new) if _is_post(n)), len(new))
    if any(not _is_post(n) for n in new[first_post:]):
        raise RuntimeError(
            "procrastinate moved over several versions at once: deploy them one after the other"
        )

    for name in [*waiting, *new[:first_post]]:
        _apply(conn, name, files[name].read_text())
        done.append(name)
    for name in new[first_post:]:
        conn.execute(
            "INSERT INTO procrastinate_applied_migrations VALUES (%s, NULL)", (name,)
        )
    return done


def main() -> None:
    settings = Settings()  # type: ignore[call-arg]
    url = database_url(settings).set(drivername="postgresql")
    password = iam_password() if settings.db_iam_auth else url.password
    with psycopg.connect(
        url.render_as_string(hide_password=False), password=password, autocommit=True
    ) as conn:
        done = upgrade(conn)
    print(f"queue schema: {', '.join(done) if done else 'up to date'}")


if __name__ == "__main__":
    main()
