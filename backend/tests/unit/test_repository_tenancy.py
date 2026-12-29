"""Row ownership (no IDOR) is enforced by CI, not by review memory.

Every public function in a file that builds SQL (repositories, and any module that imports a
SQLAlchemy query builder) and looks rows up by an id, token or hash must be scoped to an org: it takes ``org_id``
(or ``org_ids``, or an ``OrgContext`` named ``ctx``) and uses it. A new exception needs a reason."""

import ast
from pathlib import Path

SRC = Path(__file__).parents[2] / "src" / "recruitai"
ORG = {"org_id", "org_ids"}
SQL_BUILDERS = {"select", "update", "delete", "insert", "text"}

# "<file relative to SRC>:<function>": why no org filter is needed.
EXEMPT = {
    "modules/documents/service.py:content_path": "builds a path, no query; the route it names is org-scoped",
    "core/tenancy.py:get_org_context": "it is the membership check that yields the org",
    "core/tasks.py:mark_done": "worker step: task id from the job it was enqueued with",
    "core/tasks.py:mark_failed": "worker step: task id from the job it was enqueued with",
    "ai/usage.py:count_calls_today": "quota count, per user or platform-wide; returns a number",
    "ai/usage.py:used_today": "quota count, per user or platform-wide; returns two numbers",
    "ai/usage.py:effective_quota": "users table: user id from the token or a task",
    "ai/usage.py:raised_quota": "call limit for the user id from the token or a task",
    "ai/usage.py:effective_token_quota": "settings and the users table, for the id from the token",
    "ai/usage.py:check_quota": "quota count for the user id from the token; returns nothing",
    "ai/usage.py:finish_call": "closes the ai_calls row its own start_call opened",
    "ai/overrides.py:set_override": "global AI model config, admin route only",
    "ai/overrides.py:clear_override": "global AI model config, admin route only",
    "modules/documents/repository.py:indexes_new_papers": "users table: user id from the token",
    "modules/identity/service.py:owned_org_ids": "users table: user id from the token or a sweep",
    "modules/identity/service.py:mark_radar_notice": "users table: user id from the token or a sweep",
    "modules/identity/service.py:email_of": "users table: user id from the token or a sweep",
    "modules/identity/service.py:verified_email_of": "users table: user id from the token or a sweep",
    "modules/identity/service.py:mark_warned": "users table: user id from the token or a sweep",
    "modules/identity/service.py:user_language": "users table: user id from the token or a sweep",
    "modules/identity/service.py:set_preferences": "users table: user id from the token",
    "modules/identity/service.py:set_blocked": "admin route only: target user id from the URL",
    "modules/agents/connections/repository.py:pending_by_hash": "one-time link code is the credential",
    "modules/agents/connections/repository.py:chat_is_linked": "Telegram chat id from the bot update, not a request",
    "modules/agents/connections/repository.py:delete_by_chat": "Telegram chat id from the bot update, not a request",
    "modules/agents/connections/repository.py:by_chat": "Telegram chat id from the bot update, not a request",
    "modules/agents/contacts/repository.py:count_for_user": "scoped by user_id from the token",
    "modules/agents/contacts/repository.py:by_confirm_hash": "e-mailed confirm token is the credential",
    "modules/agents/contacts/repository.py:by_unsubscribe_token": "e-mailed unsubscribe token is the credential",
    "modules/agents/contacts/repository.py:is_suppressed": "global suppression list by e-mail hash",
    "modules/agents/contacts/repository.py:suppress_everywhere": "global suppression list by e-mail hash",
    "modules/agents/contacts/repository.py:count_invites_today": "invite rate limit; returns a number",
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
    # what carries the org: the request's context, or a file's chat or work (``Home``)
    if holder := next((h for h in ("ctx", "home") if h in args), None):
        return any(
            isinstance(n, ast.Attribute)
            and n.attr == "org_id"
            and isinstance(n.value, ast.Name)
            and n.value.id == holder
            for n in nodes
        )
    return None


def _builds_sql(tree: ast.Module) -> bool:
    """Imports a SQL builder from SQLAlchemy, however the import is written."""
    return any(
        isinstance(n, ast.ImportFrom)
        and (n.module or "").startswith("sqlalchemy")
        and any(a.name in SQL_BUILDERS for a in n.names)
        for n in ast.walk(tree)
    )


def _sql_files() -> list[tuple[str, ast.Module]]:
    files = []
    for path in sorted(SRC.rglob("*.py")):
        rel, tree = path.relative_to(SRC).as_posix(), ast.parse(path.read_text())
        if "repositor" in rel or _builds_sql(tree):
            files.append((rel, tree))
    return files


def _findings() -> tuple[list[str], set[str]]:
    bad, seen = [], set()
    for rel, tree in _sql_files():
        for fn in ast.walk(tree):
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


def test_new_tables_with_org_id_enable_row_level_security():
    """ADR 0055: from migration 0054 on, a table with ``org_id`` needs ``enable_rls(op, "<table>")``
    in the same or a later migration (the policy helper lives in ``alembic/rls.py``)."""
    created, enabled = set(), set()
    versions = SRC.parents[1] / "alembic" / "versions"
    for path in sorted(versions.glob("*.py")):
        if int(path.name.split("_")[1]) < 54:
            continue
        for n in ast.walk(ast.parse(path.read_text())):
            if not (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)):
                continue
            consts = [a.value for a in n.args if isinstance(a, ast.Constant)]
            if n.func.attr == "create_table" and any(
                isinstance(a, ast.Call)
                and a.args
                and getattr(a.args[0], "value", "") == "org_id"
                for a in n.args
            ):
                created.add(consts[0])
            elif n.func.attr == "enable_rls" and len(n.args) == 2:
                enabled.add(getattr(n.args[1], "value", None))
    assert created - enabled == set()
    assert {"permissions", "authority_events"} <= created  # the scan is not vacuous
