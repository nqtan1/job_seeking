"""The flow graph (ADR 0031): schema, validation and the data rules, with no I/O.

Identity rule: nodes and edges are UUIDs; wiring never uses a name. Isolation rule: a node's inputs
come ONLY from the ``map`` of its incoming edges, and an edge's templates may reference only the
fields of that edge's source node. There is nowhere else for data to travel. The editor preview and
the engine both call ``render_map``, so they cannot disagree."""

import math
import re
from collections import defaultdict, deque
from dataclasses import dataclass
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from recruitai.core import tools as registry
from recruitai.modules.agents.blocks import (
    catalogue,  # noqa: F401  registers the blocks
)
from recruitai.modules.agents.helpers.schemas import (
    EXTRA_INPUT,
    MAX_INPUT_CHARS,
    FieldName,
    InputField,
    VersionSpec,
)

SCHEMA_VERSION: Final = 2  # 2: a tool step keeps what is set on it in ``settings``
MAX_NODES = 15
MAX_EDGES = 30
MAX_MAPS = 10
MAX_TEMPLATE = 2_000
TOKEN = re.compile(r"\{\{\s*([a-z][a-z0-9_]{0,31})\s*\}\}")
ANY_BRACES = re.compile(r"\{\{|\}\}")
Template = Annotated[str, StringConstraints(max_length=MAX_TEMPLATE)]


class Position(BaseModel):
    x: float = 0
    y: float = 0


class _Node(BaseModel):
    id: UUID
    position: Position = Position()


def _unique(fields: list[InputField]) -> list[InputField]:
    if len({f.name for f in fields}) != len(fields):
        raise ValueError("duplicate field names")
    return fields


class InputNode(_Node):
    type: Literal["input"] = "input"
    fields: Annotated[
        list[InputField], Field(min_length=1, max_length=6), AfterValidator(_unique)
    ]


class OutputNode(_Node):
    type: Literal["output"] = "output"
    fields: Annotated[
        list[InputField], Field(min_length=1, max_length=6), AfterValidator(_unique)
    ]


class AgentNode(_Node):
    type: Literal["agent"] = "agent"
    agent_id: UUID
    agent_version_id: UUID
    # Team review: a higher agent checks the answer and may send it back with feedback, at most
    # ``rounds`` times (ADR 0067). Its latest version is used; none = no review.
    reviewer_id: UUID | None = None
    rounds: int | None = Field(None, ge=1, le=3)  # none = 2

    @model_validator(mode="after")
    def _reviewer(self) -> "AgentNode":
        if self.reviewer_id == self.agent_id:
            raise ValueError("an agent cannot review itself")
        return self


class ConditionNode(_Node):
    type: Literal["condition"] = "condition"
    op: Literal["eq", "neq", "contains", "gt", "lt"]
    value: str = Field(max_length=200)


class TransformNode(_Node):
    type: Literal["transform"] = "transform"
    op: Literal["trim", "truncate", "lower", "upper", "first_line"]
    arg: int | None = Field(None, ge=1, le=MAX_INPUT_CHARS)

    @model_validator(mode="after")
    def _arg(self) -> "TransformNode":
        if (self.op == "truncate") != (self.arg is not None):
            raise ValueError("only truncate takes a number")
        return self


# ADR 0032, 0039: a closed list of actions, the tools of ``core.tools``. Each has fixed inputs
# ``(name, required)`` and outputs; the user only chooses which one and wires the edges. There is no
# config a user could put a URL or code in.


def _known_tool(v: str) -> str:
    if v not in registry.all():
        raise ValueError("unknown tool")
    return v


MAX_FIXED_CHARS = 500
MAX_SETTINGS = 12
# What can be typed on a step: plain text for an input. Never an address to open (``url``: the page
# reader only follows what an earlier step handed over) and never the engine's own list (``items``).
NOT_TYPEABLE = {"url", "items"}
# Schema 1 kept a step's settings in these three fields; schema 2 keeps them all in ``settings``.
LEGACY = ("fixed", "minutes", "flow_id")
StepValue = Annotated[str, StringConstraints(max_length=MAX_FIXED_CHARS)] | int | bool


def step_fields(tool: registry.Tool) -> tuple[registry.Field, ...]:
    """What a step of this block can have set, for the step editor (contracts §6): text for each
    input that can be typed, then the block's own settings."""
    own = {f.key for f in tool.settings}
    typed = tuple(
        registry.Field(name, "text", f"helpers.fixed.{name}")
        for name, _ in tool.inputs
        if name not in NOT_TYPEABLE | own
    )
    return typed + tool.settings


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(str(value))
    except ValueError:
        return None


class ToolNode(_Node):
    type: Literal["tool"] = "tool"
    tool: Annotated[str, AfterValidator(_known_tool)]
    settings: dict[str, StepValue] = Field(
        default={},
        max_length=MAX_SETTINGS,
        description="What is set on the step, by the keys of the tool's ``settings`` fields: text "
        "typed for an input (used only when no link maps it; a link, even on a branch not taken, "
        "owns the input) and the block's own settings, such as a wait's minutes.",
    )
    # ponytail: schema 1 fields, filled from ``settings`` for the old canvas; drop them when it is
    # retired (L8). A step sent with any of them takes them over ``settings`` (the old canvas edits
    # only these), so the step editor sends ``settings`` alone.
    minutes: int | None = Field(
        None, description="Old editor only: a copy of ``settings.minutes``."
    )
    flow_id: UUID | None = Field(
        None, description="Old editor only: a copy of ``settings.flow_id``."
    )
    fixed: dict[str, str] = Field(
        default={},
        description="Old editor only: a copy of the typed inputs in ``settings``.",
    )

    @model_validator(mode="before")
    @classmethod
    def _upgrade(cls, data: Any) -> Any:
        """A step in the schema 1 shape (stored, or sent by the old canvas) into ``settings``."""
        if not isinstance(data, dict) or not any(k in data for k in LEGACY):
            return data
        tool = registry.all().get(data.get("tool", ""))
        inputs = {name for name, _ in tool.inputs} if tool else set()
        kept = {
            k: v
            for k, v in (data.get("settings") or {}).items()
            if k not in inputs and k not in LEGACY
        }
        legacy = {"minutes": data.get("minutes"), "flow_id": data.get("flow_id")}
        settings = kept | (data.get("fixed") or {})
        settings |= {
            k: str(v) if k == "flow_id" else v
            for k, v in legacy.items()
            if v is not None
        }
        return {k: v for k, v in data.items() if k not in LEGACY} | {
            "settings": settings
        }

    @model_validator(mode="after")
    def _mirror(self) -> "ToolNode":
        """Blank text is unset; the schema 1 fields repeat ``settings`` (checked by the service)."""
        self.settings = {
            k: v.strip() if isinstance(v, str) else v
            for k, v in self.settings.items()
            if not isinstance(v, str) or v.strip()
        }
        inputs = {name for name, _ in registry.get(self.tool).inputs}
        self.fixed = {
            k: v for k, v in self.settings.items() if k in inputs and isinstance(v, str)
        }
        minutes = self.settings.get("minutes")
        self.minutes = minutes if type(minutes) is int else None
        self.flow_id = _uuid(self.settings.get("flow_id"))
        return self


Node = Annotated[
    InputNode | OutputNode | AgentNode | ConditionNode | TransformNode | ToolNode,
    Field(discriminator="type"),
]


# where a line meets a step on the canvas; none = the usual side (out right, in left). Drawing only.
Side = Literal["top", "bottom"]


class End(BaseModel):
    node: UUID
    port: Literal["out", "true", "false"] = "out"
    side: Side | None = None


class MapEntry(BaseModel):
    input: FieldName
    value: Template


class Edge(BaseModel):
    id: UUID
    from_: End = Field(alias="from")
    to: UUID
    map: list[MapEntry] = Field(max_length=MAX_MAPS)
    to_side: Side | None = None

    model_config = {"populate_by_name": True}


class Graph(BaseModel):
    """The steps in the order the editor lists them; a Condition's true/false exits are its
    branches. Schema 1 graphs are read as schema 2 (``ToolNode._upgrade``) and answered as 2."""

    schema_version: Literal[1, 2] = SCHEMA_VERSION
    nodes: list[Node] = Field(max_length=MAX_NODES)
    edges: list[Edge] = Field(default=[], max_length=MAX_EDGES)
    # ADR 0081. Ids only (this module knows no library): one that is not the person's finds nothing
    scope: list[UUID] = Field(
        default=[],
        max_length=20,
        description="Where the steps and agents search the library: collections and items, by id. "
        "Empty = the whole library.",
    )

    @field_validator("schema_version")
    @classmethod
    def _current(cls, _: int) -> int:
        return SCHEMA_VERSION


@dataclass(frozen=True)
class Issue:
    code: str
    message: str
    node_id: UUID | None = None
    edge_id: UUID | None = None
    severity: Literal["error", "warning"] = "error"


@dataclass(frozen=True)
class AgentInfo:
    """What the validator needs to know about a pinned helper version."""

    spec: VersionSpec
    agent_id: UUID | None = (
        None  # the helper that owns the version (None in pure unit tests)
    )
    version: int = 0  # its number, for the ai_calls label


def input_names(node: Any, agents: dict[UUID, AgentInfo]) -> list[tuple[str, bool]]:
    """``(name, required)`` of what a node takes in."""
    match node:
        case InputNode():
            return []
        case OutputNode():
            return [(f.name, False) for f in node.fields]
        case AgentNode():
            info = agents.get(node.agent_version_id)
            if info is None:
                return []
            own = [(i.name, i.required) for i in info.spec.inputs]
            return own if EXTRA_INPUT in dict(own) else [*own, (EXTRA_INPUT, False)]
        case ConditionNode():
            return [("value", True)]
        case TransformNode():
            return [("text", True)]
        case ToolNode():
            return list(registry.get(node.tool).inputs)
    return []


def output_names(node: Any, agents: dict[UUID, AgentInfo]) -> list[str]:
    match node:
        case InputNode():
            return [f.name for f in node.fields]
        case AgentNode():
            info = agents.get(node.agent_version_id)
            if info is None:
                return []
            out = info.spec.output
            return ["text"] if out.kind == "text" else [f.name for f in out.fields]
        case ConditionNode():
            return ["value"]
        case TransformNode():
            return ["text"]
        case ToolNode():
            return list(registry.get(node.tool).outputs)
    return []  # an output node is a sink


def topological(graph: Graph) -> list[UUID] | None:
    """Node ids in a stable execution order (graph order breaks ties), or None on a cycle."""
    order = {n.id: i for i, n in enumerate(graph.nodes)}
    indeg = {n.id: 0 for n in graph.nodes}
    out: dict[UUID, list[UUID]] = defaultdict(list)
    for e in graph.edges:
        if e.from_.node in indeg and e.to in indeg:
            out[e.from_.node].append(e.to)
            indeg[e.to] += 1
    ready = deque(
        sorted((n for n, d in indeg.items() if d == 0), key=order.__getitem__)
    )
    result: list[UUID] = []
    while ready:
        n = ready.popleft()
        result.append(n)
        for m in sorted(out[n], key=order.__getitem__):
            indeg[m] -= 1
            if indeg[m] == 0:
                ready.append(m)
    return result if len(result) == len(indeg) else None


def _owns(agents: dict[UUID, AgentInfo], node: "AgentNode") -> bool:
    """The pinned version exists and really belongs to the helper the node names."""
    info = agents.get(node.agent_version_id)
    return info is not None and info.agent_id in (None, node.agent_id)


def validate(graph: Graph, agents: dict[UUID, AgentInfo]) -> list[Issue]:
    """Every problem the graph has, with the node/edge to jump to. Server-side and authoritative."""
    issues: list[Issue] = []
    nodes = {n.id: n for n in graph.nodes}
    if len(nodes) != len(graph.nodes):
        return [Issue("duplicate_node_id", "Two steps share an id.")]
    edge_ids = [e.id for e in graph.edges]
    if len(set(edge_ids)) != len(edge_ids):
        return [Issue("duplicate_edge_id", "Two connections share an id.")]
    kinds = [n.type for n in graph.nodes]
    if kinds.count("input") != 1:
        issues.append(Issue("input_count", "A flow needs exactly one Input step."))
    if kinds.count("output") != 1:
        issues.append(Issue("output_count", "A flow needs exactly one Output step."))
    for n in graph.nodes:
        if isinstance(n, AgentNode) and not _owns(agents, n):
            issues.append(Issue("agent_unavailable", "This helper is missing.", n.id))

    # A missing helper hides its fields: report it once, not as a cascade of unknown names.
    blind = {
        n.id for n in graph.nodes if isinstance(n, AgentNode) and not _owns(agents, n)
    }
    fed: dict[UUID, set[str]] = defaultdict(set)
    edge_issues, ends_ok = _edge_issues(graph, nodes, agents, blind, fed)
    issues += edge_issues
    issues += _shared_inputs(graph, nodes)
    for step in graph.nodes:
        if isinstance(step, ToolNode):  # text typed on a step feeds its input too
            fed[step.id] |= set(step.fixed)
    for n in graph.nodes:
        for name, required in input_names(n, agents):
            if required and name not in fed[n.id] and n.id not in blind:
                issues.append(
                    Issue("unmapped_input", f"Input “{name}” is not connected.", n.id)
                )

    if ends_ok and not any(i.code in ("input_count", "output_count") for i in issues):
        if topological(graph) is None:
            issues.append(Issue("cycle", "The flow loops back on itself."))
        else:
            issues += _reachability(graph, nodes)
    return issues


def _edge_issues(
    graph: Graph,
    nodes: dict[UUID, Any],
    agents: dict[UUID, AgentInfo],
    blind: set[UUID],
    fed: dict[UUID, set[str]],
) -> tuple[list[Issue], bool]:
    """Each connection's problems, in graph order, and whether every connection has two ends."""
    issues: list[Issue] = []
    ends_ok = True
    for e in graph.edges:
        src, dst = nodes.get(e.from_.node), nodes.get(e.to)
        if src is None or dst is None:
            issues.append(
                Issue("dangling_edge", "A connection has no end.", None, e.id)
            )
            ends_ok = False
            continue
        if e.from_.node == e.to:
            issues.append(
                Issue("self_edge", "A step cannot feed itself.", dst.id, e.id)
            )
            ends_ok = False
            continue
        if isinstance(src, OutputNode) or isinstance(dst, InputNode):
            issues.append(
                Issue("bad_direction", "Wrong connection direction.", None, e.id)
            )
            ends_ok = False
            continue
        branch = isinstance(src, ConditionNode)
        if branch != (e.from_.port in ("true", "false")):
            issues.append(
                Issue(
                    "bad_port",
                    "Only a Condition has true/false exits.",
                    src.id,
                    e.id,
                )
            )
        issues += _map_issues(e, src, dst, agents, blind, fed)
    return issues, ends_ok


def _map_issues(
    e: Edge,
    src: Any,
    dst: Any,
    agents: dict[UUID, AgentInfo],
    blind: set[UUID],
    fed: dict[UUID, set[str]],
) -> list[Issue]:
    """The problems of one connection's mappings (``fed`` records which inputs they feed)."""
    issues: list[Issue] = []
    sources = set(output_names(src, agents))
    targets = {name for name, _ in input_names(dst, agents)}
    seen: set[str] = set()
    for m in e.map:
        if m.input not in targets and dst.id not in blind:
            issues.append(
                Issue(
                    "unknown_input",
                    f"“{m.input}” is not an input there.",
                    dst.id,
                    e.id,
                )
            )
        if m.input in seen:
            issues.append(
                Issue("duplicate_input", f"“{m.input}” is mapped twice.", dst.id, e.id)
            )
        seen.add(m.input)
        fed[dst.id].add(m.input)
        leftovers = TOKEN.sub("", m.value)
        if ANY_BRACES.search(leftovers):
            issues.append(
                Issue("bad_template", "Malformed {{ }} in a value.", dst.id, e.id)
            )
        if (
            m.input == "url"
            and isinstance(dst, ToolNode)
            and dst.tool == "read_page"
            and TOKEN.search(m.value)
            and (
                isinstance(src, AgentNode)
                or (isinstance(src, ToolNode) and registry.get(src.tool).untrusted)
            )
        ):  # a warning only: injected text could aim the fetch at a hostile address
            issues.append(
                Issue(
                    "untrusted_url",
                    "This address comes from text written by an AI or a web page; it could "
                    "point anywhere. Only keep it if you trust that text.",
                    dst.id,
                    e.id,
                    "warning",
                )
            )
        for field in TOKEN.findall(m.value):
            if field not in sources and src.id not in blind:
                issues.append(
                    Issue(
                        "unknown_field",
                        f"“{field}” is not an output of the previous step.",
                        dst.id,
                        e.id,
                    )
                )
    return issues


def _shared_inputs(graph: Graph, nodes: dict[UUID, Any]) -> list[Issue]:
    """Two links into one input are legitimate only as the two exits of one Condition (a merge);
    otherwise the engine would have to guess which wins, so it is an error before any AI is spent."""
    feeders: dict[tuple[UUID, str], list[Edge]] = defaultdict(list)
    for e in graph.edges:
        for m in e.map:
            feeders[(e.to, m.input)].append(e)
    out: list[Issue] = []
    for (to, name), edges in feeders.items():
        if len(edges) < 2:
            continue
        branches = {(e.from_.node, e.from_.port) for e in edges}
        sources = {e.from_.node for e in edges}
        exclusive = (
            len(edges) == 2
            and len(sources) == 1
            and isinstance(nodes.get(next(iter(sources))), ConditionNode)
            and len(branches) == 2
        )
        if not exclusive:
            out.append(
                Issue(
                    "shared_input",
                    f"“{name}” is fed by two links at once.",
                    to,
                    edges[1].id,
                )
            )
    return out


def _reachability(graph: Graph, nodes: dict[UUID, Any]) -> list[Issue]:
    fwd: dict[UUID, list[UUID]] = defaultdict(list)
    back: dict[UUID, list[UUID]] = defaultdict(list)
    for e in graph.edges:
        fwd[e.from_.node].append(e.to)
        back[e.to].append(e.from_.node)

    def reach(start: list[UUID], adj: dict[UUID, list[UUID]]) -> set[UUID]:
        seen, stack = set(start), list(start)
        while stack:
            for m in adj[stack.pop()]:
                if m not in seen:
                    seen.add(m)
                    stack.append(m)
        return seen

    entry = [
        n.id
        for n in graph.nodes
        if n.type == "input" or (isinstance(n, ToolNode) and n.tool == "job_lookup")
    ]
    exit_ = [n.id for n in graph.nodes if n.type == "output"]
    from_input, to_output = reach(entry, fwd), reach(exit_, back)
    issues = []
    for n in graph.nodes:
        if n.id not in from_input:
            issues.append(
                Issue("unreachable", "This step gets nothing from Input.", n.id)
            )
        elif n.id not in to_output:
            issues.append(
                Issue(
                    "dead_end",
                    "This step's result is never used.",
                    n.id,
                    None,
                    "warning",
                )
            )
    return issues


# data rules, shared by the engine and the editor preview


def _text(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list):
        return "\n".join(f"- {_text(v)}" for v in value)
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return "" if value is None else str(value)


def render_map(
    entries: list[MapEntry], outputs: dict[str, Any]
) -> tuple[dict[str, str], bool]:
    """One hand-off: the values the target receives, and whether any was cut at the cap.
    ``outputs`` is the source node's output, the only thing a template can read."""
    out: dict[str, str] = {}
    truncated = False
    for m in entries:
        text = TOKEN.sub(lambda t: _text(outputs.get(t.group(1))), m.value)
        if len(text) > MAX_INPUT_CHARS:
            text, truncated = text[:MAX_INPUT_CHARS], True
        out[m.input] = text
    return out, truncated


def apply_transform(node: TransformNode, text: str) -> str:
    match node.op:
        case "trim":
            return text.strip()
        case "lower":
            return text.lower()
        case "upper":
            return text.upper()
        case "first_line":
            return text.strip().split("\n", 1)[0]
        case "truncate":
            return text[: node.arg or 0]
    return text


def condition_holds(node: ConditionNode, text: str) -> bool:
    """Raises ValueError for a numeric test on text: the step fails loudly, it never guesses."""
    match node.op:
        case "eq":
            return text.strip().casefold() == node.value.strip().casefold()
        case "neq":
            return text.strip().casefold() != node.value.strip().casefold()
        case "contains":
            return node.value.casefold() in text.casefold()
        case "gt" | "lt":
            left, right = float(text.strip()), float(node.value.strip())
            if not (math.isfinite(left) and math.isfinite(right)):
                raise ValueError("not a finite number")
            return left > right if node.op == "gt" else left < right
    return False
