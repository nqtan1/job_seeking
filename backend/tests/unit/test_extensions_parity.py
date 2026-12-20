"""Cloud SQL lets only an admin create extensions, and the migrate role is not one: every extension a migration
creates must also be in infra/create_extensions.sh (the one-time admin step), or the deploy stops on dev and prod."""

import re
from pathlib import Path

ROOT = Path(__file__).parents[3]


def test_every_migration_extension_is_in_the_admin_script() -> None:
    wanted = {
        name
        for path in (ROOT / "backend/alembic/versions").glob("*.py")
        for name in re.findall(
            r"CREATE EXTENSION IF NOT EXISTS \"?(\w+)", path.read_text()
        )
    }
    script = (ROOT / "infra/create_extensions.sh").read_text()
    line = re.search(r'^EXT="([^"]*)"', script, re.MULTILINE)
    assert line, 'infra/create_extensions.sh has no EXT="..." line'
    assert wanted == set(line.group(1).split())
