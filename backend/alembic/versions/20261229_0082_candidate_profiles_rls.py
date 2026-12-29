"""Row-level security (ADR 0055) on candidate_profiles: the first table that had none. Each org sees its
own profile only, even when a query forgets to ask for it.

The release that runs while this is applied must already bind the org (``core.db.bind_org`` in
``candidates.repository``): older code, and a rollback to it, would find every profile missing.

Revision ID: 0082
Revises: 0081
"""

import importlib.util
from pathlib import Path
from types import ModuleType

from alembic import op

revision = "0082"
down_revision = "0081"
branch_labels = None
depends_on = None


def _rls() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "alembic_rls", Path(__file__).parents[1] / "rls.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade() -> None:
    _rls().enable_rls(op, "candidate_profiles")


def downgrade() -> None:
    _rls().disable_rls(op, "candidate_profiles")
