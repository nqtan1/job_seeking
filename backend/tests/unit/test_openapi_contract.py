"""The OpenAPI document is the contract the frontend client is generated from (`pnpm gen:api`):
every authenticated operation must document its 401, and every operation that looks a thing up
by id must document its 404, so the generated client types the error cases."""

from recruitai.main import create_app

# Routes reachable without a Firebase token, each with what protects it instead. Exact paths only:
# a new public route must be added here on purpose.
PUBLIC = {
    "/health": "liveness, no data",
    "/ready": "readiness, no data",
    "/api/ping": "warm-up, no data",
    "/api/v1/demo/status": "two public feature flags for the landing page, no data",
    "/api/public/radar-link": "HMAC-signed e-mailed link, rate-limited",
    "/api/public/email/confirm": "one-time e-mailed token (hashed), rate-limited",
    "/api/public/email/unsubscribe": "e-mailed unsubscribe token, rate-limited",
    "/_dev/storage/{key:path}": "HMAC-signed link; mounted only with local storage (ENV=local)",
}
# Routes that check the token but skip the org context (so also its blocked-user check).
TOKEN_ONLY = {
    "/api/v1/me/sessions/revoke": "acts only on the caller's own Firebase sessions",
}


def test_every_authenticated_operation_documents_401_and_id_lookups_document_404():
    paths = create_app().openapi()["paths"]
    missing_401, missing_404 = [], []
    for path, operations in paths.items():
        if path in PUBLIC or path.startswith("/_dev"):
            continue
        for method, op in operations.items():
            codes = set(op["responses"])
            if "401" not in codes:
                missing_401.append(f"{method.upper()} {path}")
            if "{" in path and "404" not in codes:  # looks something up by id
                missing_404.append(f"{method.upper()} {path}")
    assert missing_401 == []
    assert missing_404 == []


async def test_require_role_lets_a_matching_role_through_and_forbids_the_rest():
    from uuid import uuid4

    import pytest

    from recruitai.core.errors import Forbidden
    from recruitai.core.tenancy import OrgContext, require_role

    check = require_role("owner", "recruiter")
    owner = OrgContext(org_id=uuid4(), user_id=uuid4(), role="owner")
    member = OrgContext(org_id=uuid4(), user_id=uuid4(), role="member")
    assert await check(owner) is owner
    with pytest.raises(Forbidden):
        await check(member)


def _dependency_calls(dependant) -> set:
    calls = {dependant.call}
    for sub in dependant.dependencies:
        calls |= _dependency_calls(sub)
    return calls


def test_every_route_is_authenticated_or_explicitly_public():
    """A route cannot ship unguarded by accident, under any prefix: its dependency tree must reach
    the Firebase token check, or the route is in ``PUBLIC`` (it carries its own credential).
    Admin routes must reach ``require_admin``, and admin writes ``require_admin_recent``."""
    from fastapi.routing import APIRoute
    from starlette.routing import Route

    from recruitai.core.app_check import verify_app_check
    from recruitai.core.auth import (
        get_current_user,
        get_current_user_strict,
        require_admin,
        require_admin_recent,
        require_recent_auth,
    )
    from recruitai.core.tenancy import get_org_context

    token_checks = {get_current_user, get_current_user_strict, require_recent_auth}
    app_routes = create_app().routes
    # Anything that is not an APIRoute escapes this walk: only FastAPI's own docs may be one.
    others = {
        getattr(r, "path", repr(r)) for r in app_routes if not isinstance(r, APIRoute)
    }
    assert all(
        isinstance(r, APIRoute | Route) for r in app_routes
    )  # no mounted sub-app
    assert others <= {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}
    routes = [r for r in app_routes if isinstance(r, APIRoute)]
    unprotected, not_admin = [], []
    for route in routes:
        calls = _dependency_calls(route.dependant)
        name = f"{sorted(route.methods)} {route.path}"
        if route.path.startswith("/api/v1/admin"):
            writes = route.methods - {"GET", "HEAD"}
            if require_admin not in calls or (
                writes and require_admin_recent not in calls
            ):
                not_admin.append(name)  # admin only; writes need a recent sign-in
        if route.path in PUBLIC:
            continue
        # The free try is public by design (ADR 0047): App Check only.
        if route.path == "/api/v1/demo/run":
            assert verify_app_check in calls
            continue
        if not token_checks & calls:
            unprotected.append(name)
        elif {get_org_context, require_admin}.isdisjoint(
            calls
        ) and route.path not in TOKEN_ONLY:
            unprotected.append(f"{name} (token only: add to TOKEN_ONLY with a reason)")
    assert unprotected == []
    assert not_admin == []
    assert len(routes) >= 100  # the loop is not vacuous


def test_deployed_envs_serve_no_api_docs(monkeypatch):
    """A deployed API's run.app URL is public: no schema, Swagger or ReDoc for strangers.
    Only ENV=local serves them (``pnpm gen:api`` and CI read a local API)."""
    from fastapi.testclient import TestClient

    from recruitai import main
    from recruitai.config import get_settings

    for env in ("dev", "staging", "prod"):
        # model_copy skips the validators, so no deployed-env secrets are needed.
        deployed = get_settings().model_copy(update={"env": env})
        monkeypatch.setattr(main, "Settings", lambda s=deployed: s)
        client = TestClient(main.create_app())
        for path in ("/openapi.json", "/docs", "/redoc"):
            assert client.get(path).status_code == 404, (env, path)


def test_schema_names_are_unique_across_modules():
    """Two response models with one class name get module-qualified names in the OpenAPI document,
    which renames the type the web already reads (``S['StepOut']`` disappears). Name them apart."""
    schemas = create_app().openapi()["components"]["schemas"]
    assert [name for name in schemas if "__" in name] == []
