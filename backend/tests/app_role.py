"""The database role the app under test uses. Like the deployed API's and worker's, it owns nothing and is
no superuser, so row-level security (ADR 0055) applies to it. Made by ``fixtures/migrations.py``."""

import os

from sqlalchemy.engine import URL, make_url

APP_ROLE = "recruitai_test_app"


def as_role(url: str) -> URL:
    """The same database, signed in as the app's role (its password is its name)."""
    return make_url(url).set(username=APP_ROLE, password=APP_ROLE)


def sign_in_for_e2e() -> None:
    """For the browser tests' API and worker, before ``recruitai`` reads its settings: ``e2e_stack.sh``
    makes the role and migrates as the owner. The demo copy has no such role and stays as it is."""
    if os.environ.get("E2E_APP_ROLE"):
        url = as_role(os.environ["DATABASE_URL"])
        os.environ["DATABASE_URL"] = url.render_as_string(hide_password=False)
