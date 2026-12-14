"""The tool registry (ADR 0039): an id is registered once (handlers: test_flow_tools)."""

import pytest

import recruitai.packs  # noqa: F401  every pack registers its tools
from recruitai.core import tools


def test_a_tool_id_is_registered_once():
    with pytest.raises(RuntimeError):
        tools.register(tools.get("web_search"), None)


def test_every_tool_a_model_can_see_says_what_it_does():
    seen = [t for t in tools.all().values() if t.chat or t.mcp]
    assert seen and [t.id for t in seen if not t.description.strip()] == []
