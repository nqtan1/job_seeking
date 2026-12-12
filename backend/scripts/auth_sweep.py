"""No-login sweep (R10): call every non-public route of a running API without a token.

    uv run python scripts/auth_sweep.py https://recruitai-api-xxx.run.app [--allow-openapi]

The route list comes from the app itself (``create_app`` with ENV=local, no DB connection),
the public allowlist from ``tests/unit/test_openapi_contract.py`` (one source of truth).
Expected answers without a token:
  401  the token check (almost every route);
  403  App Check rejects first (``/api/v1/demo/run``, ADR 0047, and any App Check-gated route);
  404  a feature flag is off on that env, so the route answers 404 before auth;
  405  never expected, accepted only because it is a rejection;
  422  FastAPI rejects a path/query value before the auth dependency resolves.
Anything else (2xx, 3xx, 429, 5xx, network error) is a violation; exit 1 lists them.
``/openapi.json`` must be 404 on a deployed env (``--allow-openapi`` skips that check locally).
"""

from __future__ import annotations

import argparse
import collections
import importlib.util
import os
import sys
import uuid
from pathlib import Path

import httpx

OK = {401, 403, 404, 405, 422}
BACKEND = Path(__file__).resolve().parents[1]


def _public() -> set[str]:
    path = BACKEND / "tests/unit/test_openapi_contract.py"
    spec = importlib.util.spec_from_file_location("openapi_contract", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return set(module.PUBLIC)


def _targets() -> tuple[list[tuple[str, str]], list[str]]:
    """(method, concrete path) for every non-public API route, and the skipped ones."""
    # Only builds the route table: no lifespan, so no DB or Firebase call.
    for key, value in {
        "ENV": "local",
        "DATABASE_URL": "postgresql+psycopg://sweep:sweep@localhost:1/sweep",
        "FIREBASE_PROJECT_ID": "demo-recruitai",
    }.items():
        os.environ.setdefault(key, value)
    from fastapi.routing import APIRoute

    from recruitai.main import create_app

    public = _public()
    targets: list[tuple[str, str]] = []
    skipped: list[str] = []
    for route in create_app().routes:
        path = getattr(route, "path", "?")
        if not isinstance(route, APIRoute):
            skipped.append(f"{path}: not an API route ({type(route).__name__})")
            continue
        if path in public:
            skipped.append(f"{path}: public allowlist")
            continue
        concrete = path
        for param in route.dependant.path_params:
            value = (
                str(uuid.uuid4()) if param.field_info.annotation is uuid.UUID else "x"
            )
            concrete = concrete.replace(f"{{{param.name}}}", value)
        targets += [(method, concrete) for method in sorted(route.methods)]
    return targets, skipped


def _call(client: httpx.Client, method: str, path: str) -> int | str:
    body: dict[str, str] | None = {} if method in {"POST", "PUT", "PATCH"} else None
    for attempt in range(2):  # one retry, network errors only
        try:
            return client.request(method, path, json=body).status_code
        except httpx.HTTPError as exc:
            if attempt:
                return type(exc).__name__
    return "unreachable"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("base_url")
    parser.add_argument(
        "--allow-openapi", action="store_true", help="local API: skip the 404 check"
    )
    args = parser.parse_args()
    targets, skipped = _targets()
    violations: list[str] = []
    tally: collections.Counter[int | str] = collections.Counter()
    by_status: dict[int | str, list[str]] = collections.defaultdict(list)
    with httpx.Client(
        base_url=args.base_url.rstrip("/"), timeout=15, follow_redirects=False
    ) as client:
        for method, path in targets:
            status = _call(client, method, path)
            tally[status] += 1
            by_status[status].append(f"{method} {path}")
            if status not in OK:
                violations.append(f"{method} {path} -> {status}")
        if not args.allow_openapi:
            status = _call(client, "GET", "/openapi.json")
            if status != 404:
                violations.append(f"GET /openapi.json -> {status} (want 404)")
    if tally[401] < len(targets) // 2:  # a wrong URL answers 404 everywhere: not a pass
        violations.append(
            f"only {tally[401]} answers were 401: is {args.base_url} the API?"
        )
    for line in skipped:
        print(f"skipped  {line}")
    for status in sorted(by_status, key=str):
        if status != 401:  # 401 is the norm: list only the exceptions
            for call in by_status[status]:
                print(f"{status}  {call}")
    print(f"calls={len(targets)} " + " ".join(f"{s}={n}" for s, n in tally.items()))
    for line in violations:
        print(f"VIOLATION  {line}")
    return 1 if violations else 0


if __name__ == "__main__":
    sys.exit(main())
