"""Row-level security (ADR 0055) on letters and letter_versions, which keeps the full text of every
version: one without the other would protect nothing.

As for 0082, the release that runs while this is applied must already bind the org: older code, and a
rollback to it, would find no letter.

Revision ID: 0083
Revises: 0082
"""

import importlib.util
from pathlib import Path
from types import ModuleType

from alembic import op

revision = "0083"
down_revision = "0082"
branch_labels = None
depends_on = None

_TABLES = ("letters", "letter_versions")


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade() -> None:
    for table in _TABLES:
        _rls().enable_rls(op, table)


def downgrade() -> None:
    for table in reversed(_TABLES):
        _rls().disable_rls(op, table)
