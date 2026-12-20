"""Longer agent skills (ADR 0062): a name up to 200 characters, instructions up to 6000 (an uploaded
.md file is rarely 800 characters). The session still reads at most `SKILLS_CHARS` of them.

Revision ID: 0066
Revises: 0065
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0066"
down_revision: str | None = "0065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _limits(name: int, instructions: int) -> None:
    op.drop_constraint("name", "skills", type_="check")
    op.create_check_constraint(
        "name", "skills", f"char_length(name) BETWEEN 1 AND {name}"
    )
    op.drop_constraint("instructions", "skill_versions", type_="check")
    op.create_check_constraint(
        "instructions",
        "skill_versions",
        f"char_length(instructions) BETWEEN 1 AND {instructions}",
    )


def upgrade() -> None:
    _limits(200, 6000)


def downgrade() -> None:
    # Longer ones are cut to the old limits first, or the constraints could not come back.
    op.execute("UPDATE skills SET name = left(name, 80)")
    op.execute("UPDATE skill_versions SET instructions = left(instructions, 4000)")
    _limits(80, 4000)
