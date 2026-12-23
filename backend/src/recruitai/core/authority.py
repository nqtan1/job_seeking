"""Who may run a tool, now (ADR 0054): one pure function over the actor, the tool and the facts
the caller read. No SQL, no web framework, no module imports; ``core.tool_calls`` reads the facts,
asks ``decide`` and enforces the answer."""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from recruitai.core.errors import AppError
from recruitai.core.tools import Tool

Level = Literal[
    0, 1, 2, 3, 4
]  # A0 read, A1 research, A2 draft, A3 act with OK, A4 act alone
Role = Literal["owner", "member"]
Via = Literal["chat", "flow", "agent", "session", "confirm"]
Outcome = Literal["allow", "review", "deny"]
Reason = Literal[
    "ok",
    "by_person",
    "by_flow",
    "by_permission",
    "needs_review",
    "paused",
    "hard_deny",
    "not_configured",
    "not_connected",
    "above_level",
    "cap_reached",
    "expired",
    "unsafe_url",
    "too_large",
    "timeout",
    "upstream_down",
]

# Tool ids refused at every level. Empty today; MCP write tools that cannot be classified join it.
HARD_DENY: frozenset[str] = frozenset()


@dataclass(frozen=True)
class Actor:
    org_id: UUID
    user_id: UUID | None
    role: Role
    via: Via
    agent_id: UUID | None = None
    agent_level: Level = 3  # a person in chat counts as 3
    person_present: bool = False  # True only for "chat" and "confirm"


@dataclass(frozen=True)
class Facts:
    """Read once per call by ``tool_calls`` (``decide`` stays pure)."""

    paused: bool  # organizations.agents_paused_at is set
    enabled: bool  # tool on for this agent: pack flag on, ``needs`` settings present
    connected: (
        bool  # connection present, not expired, has the scope (True if none needed)
    )
    permission_id: UUID | None  # a standing permission matching (tool, target), or None
    cap_left: bool  # a claim would succeed (checked last, claimed only on allow)


@dataclass(frozen=True)
class Decision:
    outcome: Outcome
    reason: Reason
    permission_id: UUID | None = None


class NeedsReview(AppError):
    """The person must approve first: the call did not run."""

    status_code = 409
    code = "needs_review"
    default_detail = "This needs your approval first."

    def __init__(
        self, reason: Reason = "needs_review", payload: dict[str, str] | None = None
    ):
        super().__init__(code=reason)
        self.reason = reason
        self.review_payload = payload or {}


class Denied(AppError):
    """Refused by the authority gate: the code is the reason."""

    status_code = 403
    code = "denied"
    default_detail = "This is not allowed right now."

    def __init__(self, reason: Reason) -> None:
        super().__init__(code=reason)
        self.reason = reason


def can_grant(tool: Tool) -> bool:
    """Can a standing permission match this tool? Only an outside tool with a daily limit whose
    target is one of its inputs: what the gate can read. ``telegram_send`` names ``chat`` but takes
    no such input (it writes only to the person's own chat), so it cannot."""
    return (
        tool.effect == "outside"
        and tool.cap is not None
        and tool.target in {name for name, _ in tool.inputs}
    )


def tool_level(tool: Tool) -> Level:
    if tool.effect == "outside":
        return 3
    if tool.effect == "write":
        return 2
    return 1 if tool.untrusted else 0


def decide(actor: Actor, tool: Tool, facts: Facts) -> Decision:
    level = tool_level(tool)
    if facts.paused and level >= 2:
        return Decision("deny", "paused")
    if tool.id in HARD_DENY:
        return Decision("deny", "hard_deny")
    if not facts.enabled:
        return Decision("deny", "not_configured")
    if not facts.connected:
        return Decision("deny", "not_connected")
    if level > actor.agent_level:
        return Decision("deny", "above_level")
    reason: Reason = "ok"
    permission: UUID | None = None
    if level == 3:
        if actor.via == "confirm":
            reason = "by_person"
        elif actor.via == "flow":
            # ponytail: a saved flow is the person's own design; temporary until flows get
            # standing permissions and a review outcome (B9)
            reason = "by_flow"
        elif facts.permission_id and actor.agent_level == 4:
            reason, permission = "by_permission", facts.permission_id
        else:
            return Decision("review", "needs_review")
    if tool.cap and not facts.cap_left:
        return Decision("deny", "cap_reached")
    return Decision("allow", reason, permission)
