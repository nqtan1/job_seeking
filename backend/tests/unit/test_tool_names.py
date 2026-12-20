"""Every tool in the registry has its name in en, fr and vi: the web shows the raw id otherwise (the Daybook
calendar tools shipped without one)."""

import importlib
import re
from pathlib import Path

from recruitai.core import tools as registry

STEPS = Path(__file__).parents[3] / "web/src/i18n/messages/steps.ts"


def test_every_tool_is_named_in_every_language() -> None:
    importlib.import_module("recruitai.packs")  # registers every tool pack
    text = STEPS.read_text()
    unnamed = [
        tool_id
        for tool_id in registry.all()
        if len(re.findall(rf"'helpers\.tool\.{tool_id}\.name'", text)) != 3
    ]
    assert unnamed == []
