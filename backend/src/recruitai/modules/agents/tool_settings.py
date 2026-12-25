"""What a person can set on a tool (ADR 0056, contracts §6): the fields come from the registry,
the values from ``tool_settings``, and secret fields live sealed in ``core.secrets`` (never read
back: the answer is only ``{"set": true}``)."""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core import secrets
from recruitai.core import tools as registry
from recruitai.core.errors import NotFound, ValidationFailed
from recruitai.core.export import rows_as_dicts
from recruitai.modules.agents import tool_settings_repository as repo

MAX_TEXT = 2000
MAX_LIST = 50


def _tool(tool_id: str) -> registry.Tool:
    # "core" blocks (for_each, wait, review) keep their settings on each flow step, not per org
    if tool_id not in registry.all() or registry.get(tool_id).pack == "core":
        raise NotFound("Not found.")
    return registry.get(tool_id)


def secret_name(tool_id: str, key: str) -> str:
    return f"{tool_id}.{key}"


def _check(field: registry.Field, value: Any) -> Any:
    """The value in its stored shape, or ValueError (the caller names the field, never the value)."""
    match field.kind:
        case "text" | "secret":
            ok = isinstance(value, str) and len(value) <= MAX_TEXT
        case "switch":
            ok = isinstance(value, bool)
        case "number":
            ok = (
                isinstance(value, int)
                and not isinstance(value, bool)
                and (field.min is None or value >= field.min)
                and (field.max is None or value <= field.max)
            )
        case "choice":
            ok = value in field.choices
        case "list":
            ok = (
                isinstance(value, list)
                and len(value) <= MAX_LIST
                and all(isinstance(v, str) and len(v) <= MAX_TEXT for v in value)
            )
    if not ok:
        raise ValueError
    return value


def check_values(
    fields: tuple[registry.Field, ...], values: dict[str, Any]
) -> list[dict[str, str]]:
    """What is wrong with ``values`` against ``fields`` (unknown key, invalid value), by field key
    only, never the value. Shared by tool settings and flow step settings."""
    by_key = {f.key: f for f in fields}
    errors: list[dict[str, str]] = []
    for key, value in values.items():
        try:
            _check(by_key[key], value)
        except KeyError:
            errors.append({"field": key, "code": "unknown"})
        except ValueError:
            errors.append({"field": key, "code": "invalid"})
    return errors


async def read(db: AsyncSession, *, org_id: UUID, tool_id: str) -> dict[str, Any]:
    tool = _tool(tool_id)
    stored = await repo.get_values(db, org_id=org_id, tool_id=tool_id)
    sealed = set(await secrets.names(db, org_id, f"{tool_id}."))
    values: dict[str, Any] = {}
    for f in tool.settings:
        if f.kind == "secret":
            values[f.key] = {"set": secret_name(tool_id, f.key) in sealed}
        elif f.key in stored:
            values[f.key] = stored[f.key]
    return {"fields": tool.settings, "values": values}


async def write(
    db: AsyncSession, *, org_id: UUID, tool_id: str, values: dict[str, Any]
) -> dict[str, Any]:
    """Validate against the fields, then store. A secret field left out stays as it is; an empty
    string clears it. Errors name the field keys only. The caller commits."""
    tool = _tool(tool_id)
    fields = {f.key: f for f in tool.settings}
    stored = await repo.get_values(db, org_id=org_id, tool_id=tool_id)
    sealed = set(await secrets.names(db, org_id, f"{tool_id}."))
    errors = check_values(tool.settings, values)
    bad = {e["field"] for e in errors}
    plain: dict[str, Any] = {}
    secret_values: dict[str, str] = {}
    for key, f in fields.items():
        if key in bad:
            continue
        if key in values:
            if f.kind == "secret":
                secret_values[key] = values[key]
            else:
                plain[key] = values[key]
        elif f.kind != "secret" and key in stored:
            plain[key] = stored[key]
        if f.required and not _present(f, key, plain, secret_values, sealed, tool_id):
            errors.append({"field": key, "code": "required"})
    if errors:
        raise ValidationFailed(errors=errors)
    for key, v in secret_values.items():
        name = secret_name(tool_id, key)
        if v:
            await secrets.seal(db, org_id, name, v)
        else:
            await secrets.forget(db, org_id, name)
    await repo.put_values(db, org_id=org_id, tool_id=tool_id, values=plain)
    return await read(db, org_id=org_id, tool_id=tool_id)


def _present(
    f: registry.Field,
    key: str,
    plain: dict[str, Any],
    secret_values: dict[str, str],
    sealed: set[str],
    tool_id: str,
) -> bool:
    if f.kind == "secret":
        if key in secret_values:
            return bool(secret_values[key])
        return secret_name(tool_id, key) in sealed
    return plain.get(key) not in (None, "", [])


async def _for_handler(c: registry.Call) -> dict[str, Any] | None:
    """The settings of tool ``c.get("tool")`` with its secrets opened, for that tool's own handler
    (``core.tools.read("tool_settings", ...)``: the modules that need it cannot import agents)."""
    tool_id = c.get("tool")
    values: dict[str, Any] = (await read(c.db, org_id=c.org_id, tool_id=tool_id))[
        "values"
    ]
    for f in _tool(tool_id).settings:
        if f.kind == "secret":
            is_set = values[f.key]["set"]
            name = secret_name(tool_id, f.key)
            values[f.key] = await secrets.open_(c.db, c.org_id, name) if is_set else ""
    return values


registry.register_reader("tool_settings", _for_handler)


def has_secret_field(tool_id: str, values: dict[str, Any]) -> bool:
    return any(f.kind == "secret" and f.key in values for f in _tool(tool_id).settings)


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, object]]]:
    """Privacy export: settings values, and the names of sealed secrets (never their values)."""
    return {
        "tool_settings": rows_as_dicts(await repo.all_for_org(db, org_id=org_id)),
        "secrets": [{"name": n} for n in await secrets.names(db, org_id)],
    }
