"""Row ownership (no IDOR) is enforced by CI, not by review memory.

Every public function in a file that builds SQL (repositories, and any service that queries
directly) and looks rows up by an id, token or hash must be scoped to an org: it takes ``org_id``
(or ``org_ids``, or an ``OrgContext`` named ``ctx``) and uses it. A new exception needs a reason."""

import ast
import re
from pathlib import Path

SRC = Path(__file__).parents[2] / "src" / "recruitai"
ORG = {"org_id", "org_ids"}
BUILDS_SQL = re.compile(
    r"^from sqlalchemy(\.dialects\.postgresql)? import .*\b(select|update|delete|insert)\b",
    re.MULTILINE,
)

# Whole files that hold no tenant data: why their lookups need no org.
EXEMPT_FILES = {
    "modules/identity/service.py": "the users table: one row per person, user id from the token",
    "ai/overrides.py": "global AI model config, admin routes only",
}
# "<file relative to SRC>:<function>": why no org filter is needed.
EXEMPT = {
    "core/tenancy.py:get_org_context": "it is the membership check that yields the org",
    "modules/agents/connections/repository.py:pending_by_hash": "one-time link code is the credential",
    "modules/agents/connections/repository.py:chat_is_linked": "Telegram chat id from the bot update, not a request",
    "modules/agents/connections/repository.py:delete_by_chat": "Telegram chat id from the bot update, not a request",
    "modules/agents/contacts/repository.py:count_for_user": "scoped by user_id from the token",
    "modules/agents/contacts/repository.py:by_confirm_hash": "e-mailed confirm token is the credential",
    "modules/agents/contacts/repository.py:by_unsubscribe_token": "e-mailed unsubscribe token is the credential",
    "modules/agents/contacts/repository.py:is_suppressed": "global suppression list by e-mail hash",
    "modules/agents/contacts/repository.py:suppress_everywhere": "global suppression list by e-mail hash",
    "modules/agents/contacts/repository.py:count_invites_today": "scoped by user_id from the token",
    "modules/agents/contacts/repository.py:add_invite": "scoped by user_id from the token",
    "modules/agents/flows/repository/effects.py:release_effect": "run id from a run already loaded under its org",
    "modules/agents/flows/repository/runs.py:has_waiting_run": "worker sweep: schedule row already loaded",
    "modules/agents/flows/repository/schedules.py:last_scheduled_run": "worker sweep: schedule row already loaded",
    "modules/radar/repository.py:searches_by_ids": "worker schedule: ids from its own due-search query",
}


def _looks_up_by_id(name: str) -> bool:
    return name == "id" or name.endswith(("_id", "_ids", "token", "hash"))


def _scoped(fn: ast.FunctionDef | ast.AsyncFunctionDef, args: set[str]) -> bool | None:
    """True if an org scope is taken and used, False if taken but unused, None if not taken."""
    nodes = [n for s in fn.body for n in ast.walk(s)]
    if args & ORG:
        return bool(args & ORG & {n.id for n in nodes if isinstance(n, ast.Name)})
    if "ctx" in args:
        return any(
            isinstance(n, ast.Attribute)
            and n.attr == "org_id"
            and isinstance(n.value, ast.Name)
            and n.value.id == "ctx"
            for n in nodes
        )
    return None


def _sql_files() -> list[tuple[str, str]]:
    files = []
    for path in sorted(SRC.rglob("*.py")):
        rel, text = path.relative_to(SRC).as_posix(), path.read_text()
        if ("repositor" in rel or BUILDS_SQL.search(text)) and rel not in EXEMPT_FILES:
            files.append((rel, text))
    return files


def _findings() -> tuple[list[str], set[str]]:
    bad, seen = [], set()
    for rel, text in _sql_files():
        for fn in ast.walk(ast.parse(text)):
            if not isinstance(fn, ast.FunctionDef | ast.AsyncFunctionDef):
                continue
            if fn.name.startswith("_"):
                continue
            args = {a.arg for a in fn.args.args + fn.args.kwonlyargs}
            key, scoped = f"{rel}:{fn.name}", _scoped(fn, args)
            if scoped is False:
                bad.append(f"{key} takes an org scope but never uses it")
            elif scoped is None and any(_looks_up_by_id(a) for a in args):
                seen.add(key)
                if key not in EXEMPT:
                    bad.append(f"{key} looks rows up by id without an org scope")
    return bad, seen


def test_lookups_by_id_are_scoped_to_an_org():
    bad, seen = _findings()
    assert bad == []
    assert set(EXEMPT) - seen == set()  # stale exemptions go, so the list stays honest
    assert all((SRC / f).exists() for f in EXEMPT_FILES)
    assert len(seen) >= 10  # the scan is not vacuous


def test_no_primary_key_get_bypasses_the_org_filter():
    """``session.get(Model, id)`` loads any tenant's row: lookups go through a filtered query."""
    hits = [
        f"{p.relative_to(SRC)}:{n.lineno}"
        for p in SRC.rglob("*.py")
        for n in ast.walk(ast.parse(p.read_text()))
        if isinstance(n, ast.Call)
        and isinstance(n.func, ast.Attribute)
        and n.func.attr == "get"
        and isinstance(n.func.value, ast.Name)
        and n.func.value.id in {"session", "db"}
    ]
    assert hits == []
