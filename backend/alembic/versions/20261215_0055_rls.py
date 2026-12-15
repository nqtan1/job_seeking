"""Row-level security on the tables 0054 created (ADR 0055): ``permissions``, ``authority_events``.

Revision ID: 0055
Revises: 0054
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType

from alembic import op

revision: str = "0055"
down_revision: str | None = "0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade() -> None:
    _rls().enable_rls(op, "permissions")
    _rls().enable_rls(op, "authority_events")


def downgrade() -> None:
    _rls().disable_rls(op, "authority_events")
    _rls().disable_rls(op, "permissions")
