"""The authority gate (ADR 0054): ``decide`` row by row, every registered tool's level, and the
rule that nothing but ``tool_calls`` (and the tools service, which is only reached after it) runs a
tool handler."""

import re
from collections import Counter
from importlib import import_module
from pathlib import Path
from typing import cast
from uuid import uuid4

from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Facts, Level, Via, decide, tool_level
from recruitai.core.tools import Cap, Tool

SRC = Path(__file__).parents[2] / "src" / "recruitai"
ORG = uuid4()
PERMISSION = uuid4()

READ = Tool("t_read", "core", (), ())
RESEARCH = Tool("t_research", "web", (), (), untrusted=True)
WRITE = Tool("t_write", "core", (), (), effect="write")
SEND = Tool("t_send", "messages", (), (), effect="outside", target="to")
SEND_CAPPED = Tool(
    "t_sent", "messages", (), (), effect="outside", cap=Cap(1), target="to"
)
WRITE_CAPPED = Tool("t_wc", "core", (), (), effect="write", cap=Cap(1))

OK = Facts(
    paused=False, enabled=True, connected=True, permission_id=None, cap_left=True
)
GRANTED = Facts(
    paused=False, enabled=True, connected=True, permission_id=PERMISSION, cap_left=True
)


def actor(level: int = 3, via: str = "agent") -> Actor:
    return Actor(ORG, None, "owner", cast(Via, via), agent_level=cast(Level, level))


# (tool, actor level, via, facts, expected (outcome, reason))
TABLE = [
    # 1 paused: writes and outside stop, reads go on
    (WRITE, 3, "agent", Facts(True, True, True, None, True), ("deny", "paused")),
    (SEND, 4, "confirm", Facts(True, True, True, None, True), ("deny", "paused")),
    (RESEARCH, 3, "agent", Facts(True, True, True, None, True), ("allow", "ok")),
    # 3, 4 not set up
    (
        READ,
        4,
        "agent",
        Facts(False, False, True, None, True),
        ("deny", "not_configured"),
    ),
    (
        READ,
        4,
        "agent",
        Facts(False, True, False, None, True),
        ("deny", "not_connected"),
    ),
    # 5 above the agent's level (A0-A4 x tool level 0-3)
    *[
        (tool, level, "agent", OK, ("deny", "above_level"))
        for tool, need in ((READ, 0), (RESEARCH, 1), (WRITE, 2), (SEND, 3))
        for level in range(need)
    ],
    *[
        (tool, level, "agent", OK, ("allow", "ok"))
        for tool, need in ((READ, 0), (RESEARCH, 1), (WRITE, 2))
        for level in range(need, 5)
    ],
    # 6 the person approved a card now
    (SEND, 3, "confirm", OK, ("allow", "by_person")),
    (SEND, 3, "confirm", GRANTED, ("allow", "by_person")),
    # 7 a standing permission, only for an agent at A4
    (SEND, 4, "agent", GRANTED, ("allow", "by_permission")),
    (SEND, 3, "agent", GRANTED, ("review", "needs_review")),
    # 8 anything else at tool level 3 asks
    (SEND, 3, "agent", OK, ("review", "needs_review")),
    (SEND, 3, "flow", OK, ("allow", "by_flow")),  # temporary until B9
    (SEND, 4, "flow", OK, ("allow", "by_flow")),
    (SEND, 2, "flow", OK, ("deny", "above_level")),
    (SEND, 4, "chat", OK, ("review", "needs_review")),
    # 9 the cap is checked last
    (
        WRITE_CAPPED,
        3,
        "agent",
        Facts(False, True, True, None, False),
        ("deny", "cap_reached"),
    ),
    (
        SEND_CAPPED,
        3,
        "confirm",
        Facts(False, True, True, None, False),
        ("deny", "cap_reached"),
    ),
    (SEND, 3, "confirm", Facts(False, True, True, None, False), ("allow", "by_person")),
    # a review still needs the permission's own cap: no row 9 before row 8
    (
        SEND_CAPPED,
        3,
        "agent",
        Facts(False, True, True, None, False),
        ("review", "needs_review"),
    ),
]


def test_decide_table():
    for tool, level, via, facts, (outcome, reason) in TABLE:
        got = decide(actor(level, via), tool, facts)
        assert (got.outcome, got.reason) == (outcome, reason), (tool.id, level, via)
    assert decide(actor(4), SEND, GRANTED).permission_id == PERMISSION
    assert decide(actor(3, "confirm"), SEND, GRANTED).permission_id is None


def test_tool_level_of_every_registered_tool():
    import_module("recruitai.packs")  # registers every tool
    every = registry.all().values()
    assert Counter(tool_level(t) for t in every) == {0: 9, 1: 9, 2: 10, 3: 6}
    assert all(t.target for t in every if t.effect == "outside")
    assert {t.id: t.target for t in every if t.target} == {
        "send_email": "to",
        "telegram_send": "chat",
        "calendar_add_blocks": "calendar_id",
        "calendar_create_event": "calendar_id",
        "calendar_update_event": "calendar_id",
        "calendar_delete_event": "calendar_id",
    }


def test_only_invoke_runs_handlers():
    callers = {
        p.relative_to(SRC).as_posix()
        for p in SRC.rglob("*.py")
        if re.search(r"registry\.handler\(|\btools\.handler\(", p.read_text())
    }
    assert callers == {"core/tool_calls.py", "tools_server.py"}
