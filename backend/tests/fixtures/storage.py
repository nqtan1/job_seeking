"""Real ``LocalStorage`` pointed at a temp directory — not a hand-rolled fake, so tests
exercise the exact same code path production dev/test traffic uses."""

from pathlib import Path

import pytest

from recruitai.core.storage import LocalStorage


@pytest.fixture
def fake_storage(tmp_path: Path) -> LocalStorage:
    return LocalStorage(root=tmp_path)
