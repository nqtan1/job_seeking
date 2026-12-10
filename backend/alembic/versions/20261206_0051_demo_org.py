"""The free try's system tenant (ADR 0047): one org + one user that own the ``ai_calls`` rows of
the public demo, so the daily caps count them. The user can never sign in: its uid is no Firebase
account, its address is reserved (.invalid) and it is blocked (every request refused). Values
are copied from ``modules/demo/service.py`` (a migration never imports app code).

Revision ID: 0051
Revises: 0050
"""

from collections.abc import Sequence
from uuid import UUID

import sqlalchemy as sa

from alembic import op

revision: str = "0051"
down_revision: str | None = "0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ORG = UUID("00000000-0000-0000-0000-00000000d3e0")
USER = UUID("00000000-0000-0000-0000-00000000d3e1")
MEMBERSHIP = UUID("00000000-0000-0000-0000-00000000d3e2")


def upgrade() -> None:
    op.execute(
        sa.text(
            "INSERT INTO organizations (id, name, kind) VALUES (:org, 'Free try', 'personal')"
        ).bindparams(org=ORG)
    )
    op.execute(
        sa.text(
            "INSERT INTO users (id, firebase_uid, email, blocked_at)"
            " VALUES (:user, 'system:demo', 'demo@recruitai.invalid', now())"
        ).bindparams(user=USER)
    )
    op.execute(
        sa.text(
            "INSERT INTO memberships (id, org_id, user_id, role) VALUES (:m, :org, :user, 'owner')"
        ).bindparams(m=MEMBERSHIP, org=ORG, user=USER)
    )


def downgrade() -> None:
    # memberships and ai_calls go with them (ON DELETE CASCADE)
    op.execute(sa.text("DELETE FROM users WHERE id = :user").bindparams(user=USER))
    op.execute(sa.text("DELETE FROM organizations WHERE id = :org").bindparams(org=ORG))
