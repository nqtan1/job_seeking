"""The database role the app under test uses. Like the deployed API's and worker's, it owns nothing and is
no superuser, so row-level security (ADR 0055) applies to it. Made by ``fixtures/migrations.py``."""

from sqlalchemy.engine import URL, make_url

APP_ROLE = "recruitai_test_app"


def as_role(url: str) -> URL:
    """The same database, signed in as the app's role (its password is its name)."""
    return make_url(url).set(username=APP_ROLE, password=APP_ROLE)
