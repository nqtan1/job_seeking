"""Row-level security helper for migrations (ADR 0055). Not importable by name (``alembic/`` is the
script directory, not a package): a migration loads it by path, see 0055.

The policy lets a row through when its ``org_id`` equals ``app.org_id`` (set per transaction by
``core.db.bind_org``) or when ``app.bypass = 'on'`` (privacy sweeps only, ``core.db.bypass_rls``).
Without the setting nothing matches: a missing ``SET`` returns no rows, it never leaks.
"""

from alembic.operations import Operations

_PREDICATE = (
    "org_id = nullif(current_setting('app.org_id', true), '')::uuid "
    "OR current_setting('app.bypass', true) = 'on'"
)


def enable_rls(op: Operations, table: str) -> None:
    """ENABLE + FORCE (the table owner is subject to the policy too) + one policy for all commands."""
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY {table}_org ON {table} USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})"
    )


def disable_rls(op: Operations, table: str) -> None:
    op.execute(f"DROP POLICY IF EXISTS {table}_org ON {table}")
    op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
