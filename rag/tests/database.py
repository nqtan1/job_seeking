"""A fresh database for the tests, and the login the service has on it."""

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from rag.db import migrate
from rag.settings import Settings

# The app's login is not the owner of the tables, and no superuser: row-level security applies to
# it. The tests log in the same way, or a query that forgets its org would pass here.
ROLE = "rag_app_test"


def fresh(database_url: str) -> Settings:
    base = Settings(database_url=database_url)
    name = str(conninfo_to_dict(database_url)["dbname"])
    assert "test" in name, "refusing to run on a database that is not a test one"
    admin = make_conninfo(database_url, dbname="postgres")
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
        conn.execute(f"CREATE DATABASE {name}")
        conn.execute(
            f"DO $$ BEGIN CREATE ROLE {ROLE} LOGIN NOSUPERUSER PASSWORD 'test';"
            " EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$"
        )
    assert migrate(base, [ROLE]) == ["001_index.sql"]
    assert migrate(base, [ROLE]) == []  # a second deploy
    return Settings(
        database_url=make_conninfo(database_url, user=ROLE, password="test"),
        google_cloud_project="demo",
        model_origins="https://own.example",
    )
