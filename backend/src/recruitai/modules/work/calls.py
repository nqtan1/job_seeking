"""What a session step does with a tool (ADR 0095): which tools a session has, whether a call may run now,
and one call from start to stored answer. A call never decides what the session does next (``loop``).

Two tools are the session's own, not the registry's: the rest of a long file, and the text of a skill that did
not fit in the prompt. A third, ``agents.SPLIT``, is run by the loop itself."""

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.compress import condensing_calls, fit
from recruitai.ai.gateway import BackendCapabilities, LLMGateway, QuotaExceeded
from recruitai.ai.text import addresses, compact_json
from recruitai.config import Settings, get_settings
from recruitai.core import tool_calls
from recruitai.core import tools as registry
from recruitai.core.authority import Actor, Denied, NeedsReview
from recruitai.core.db import bind_org
from recruitai.core.errors import AiBlocked, AppError, NotFound
from recruitai.core.http_fetch import links_text
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.coach import files
from recruitai.modules.work import agents, exfil
from recruitai.modules.work.context import RESULT_CHARS
from recruitai.modules.work.exfil import READ_PAGE
from recruitai.modules.work.models import SessionStep, WorkMessage

logger = logging.getLogger(__name__)

# offered when some text of a file is not in view; it reads this work's own files only
READ_FILE = registry.Tool(
    id=files.READ, pack="core", inputs=(("file", True), ("part", False), ("find", False)),
    outputs=("text",),
    description="Read more of the text of a file the person sent (file: its key, like f1): one part "
    "of it (a number from 1), or the passages around some words (find).",
)  # fmt: skip
# offered when the agent's skills do not all fit in the prompt
READ_SKILL = registry.Tool(
    id="read_skill", pack="core", inputs=(("name", True),), outputs=("text",),
    description="Read the full text of one of the person's skills that the skills block only names. "
    "Do it before the work the skill is about.",
)  # fmt: skip
OWN = {t.id: t for t in (READ_FILE, READ_SKILL)}
PART_AI_USES = 3  # an agent that does a part only gets tools cheaper than this


async def offered(
    db: AsyncSession, org_id: UUID, settings: Settings, *, part: bool = False
) -> dict[str, registry.Tool]:
    """The tools a session may pick: runnable alone, no job, not the engine's own, plus the org's
    own approved tools (its MCP servers). The authority gate still decides each call. ``part``: for an
    agent that does a part of another's step (``agents``), which only reads, and cheaply."""
    built_in = {
        t.id: t
        for t in registry.all().values()
        if registry.has_handler(t.id)
        and not (t.chat_only or t.flow_only or t.pauses or t.starts_runs or t.needs_job)
        and (t.flag is None or getattr(settings, t.flag))
    }
    tools = built_in | {t.id: t for t in await registry.org_tools(db, org_id)}
    if part:
        return {
            i: t
            for i, t in tools.items()
            if t.effect == "read" and t.ai_uses < PART_AI_USES
        }
    return tools


async def find(
    db: AsyncSession, org_id: UUID, id: str, *, part: bool = False
) -> registry.Tool | None:
    """The tool a session's model named, or None when it is not one it may call."""
    return OWN.get(id) or (await offered(db, org_id, get_settings(), part=part)).get(id)


@dataclass(frozen=True)
class SessionCall(registry.Call):
    """A tool call of a session: the gate's audit row names the session (``authority_events``), and what
    the tool quotes is kept with its own step (several may run at once)."""

    session_id: UUID | None = None
    step_id: UUID | None = None


@dataclass(frozen=True)
class Where:
    """The session a call belongs to, as plain values: a call may run on a database session of its own."""

    org_id: UUID
    user_id: UUID
    work_id: UUID
    session_id: UUID
    agent_id: UUID | None
    scope: tuple[str, ...]


@dataclass(frozen=True)
class Outcome:
    """How a call ended. ``failed``: the model reads why and goes on. ``waits``: the person must look
    first. ``ends``: nobody can go on (refused by the gate, a quota, the guardrail)."""

    state: Literal["ok", "failed", "waits", "ends"]
    reason: str
    result: dict[str, str] | None = None
    ai_uses: int = 0


# --- may it run now? ----------------------------------------------------------------------------


def said_by_person(messages: Sequence[WorkMessage]) -> str:
    """What the person wrote in this work. An address of theirs carries nothing out, whatever its
    shape (ADR 0069); a search result still waits for them (Google's grounding terms, ADR 0082)."""
    return "\n".join(m.text for m in messages if m.role == "person")


def must_ask(
    tool: registry.Tool,
    values: dict[str, str],
    messages: Sequence[WorkMessage],
    earlier: Sequence[SessionStep],
    *,
    session_id: UUID,
    files: bool = False,
) -> bool:
    """``files``: some were sent to the work. Whether the person looks before this read goes out (``exfil``)."""
    # the text of the pages read, and the sources our own code lists (never what an org's server says)
    pages = [
        str((s.result or {}).get("text" if s.tool_id == READ_PAGE else "sources", ""))
        for s in earlier
        if s.tool_id and not registry.org_prefix(s.tool_id)
    ]
    # the links a page read gives to its own site: whatever their shape, no model wrote them
    links = [
        str((s.result or {}).get("links", ""))
        for s in earlier
        if s.tool_id == READ_PAGE
    ]
    # outsiders' text reached the model: in this session, or in the answers and notes of an earlier one
    known = registry.all()
    outside = (
        files
        or any(m.session_id != session_id for m in messages)
        or any(
            registry.org_prefix(s.tool_id)
            or s.tool_id in OWN
            or s.tool_id == agents.SPLIT.id
            or (s.tool_id in known and known[s.tool_id].untrusted)
            for s in earlier
            if s.tool_id
        )
    )
    return exfil.needs_review(
        tool, values, said=addresses("\n".join([said_by_person(messages), *links])),
        read=addresses("\n".join(pages)), outside=outside,
    )  # fmt: skip


def repeated(
    tool_id: str, asked: dict[str, str], earlier: Sequence[SessionStep]
) -> bool:
    """The same call worked already, or failed twice."""
    same = [
        s
        for s in earlier
        if s.tool_id == tool_id
        and {a["name"]: a["value"] for a in (s.plan or {}).get("inputs", [])} == asked
        and s.state in ("ok", "failed")
    ]
    return any(s.state == "ok" for s in same) or len(same) >= 2


# --- one call -----------------------------------------------------------------------------------


async def run(
    db: AsyncSession,
    llm: LLMGateway,
    where: Where,
    tool: registry.Tool,
    values: dict[str, str],
    *,
    step_id: UUID,
    actor: Actor,
) -> Outcome:
    """One call through the gate, its answer cut to what a step may keep. Never raises for a read: a read
    that breaks is a failed step. A tool that writes and breaks half-way raises (nobody knows
    what it did), so the session ends instead of trying again."""
    try:
        out = await _answer(db, llm, where, tool, values, step_id, actor)
    except NeedsReview:
        return Outcome("waits", "needs_review")
    except (Denied, QuotaExceeded, AiBlocked) as exc:
        return Outcome("ends", exc.code)
    except AppError as exc:
        harmless = tool.effect == "read" or exc.status_code < 500
        if not harmless and not isinstance(exc, registry.ToolFailed):
            logger.error("session tool failed", extra={"error_code": exc.code})
            return Outcome("ends", "session_failed")  # nobody knows what it did
        # our own words, never a provider's: what the model can do about it
        return Outcome("failed", exc.code, {"error": exc.detail}, tool.ai_uses)
    except Exception as exc:
        if tool.effect != "read":
            raise
        logger.error(
            "session tool broke",
            extra={"tool": tool.id, "error_type": type(exc).__name__},
        )
        await db.rollback()
        await bind_org(db, where.org_id)
        return Outcome("failed", "tool_failed", None, tool.ai_uses)
    # shown with grounded results only, never stored here
    out.pop(registry.SUGGESTIONS, None)
    # kept whole and first: a long page is condensed, the way further into its site is not
    links = links_text(getattr(out.get("text"), "links", ()))
    spent, kept = tool.ai_uses, {"links": links} if links else {}
    for name, value in out.items():
        text = registry.visible(value)
        spent += condensing_calls(text, RESULT_CHARS)
        kept[name] = await fit(
            llm, text, budget=RESULT_CHARS,
            purpose="what a tool returned in a research session: the next steps and the final answer rest on it",
        )  # fmt: skip
    return Outcome("ok", "ok", kept, spent)


async def _answer(
    db: AsyncSession,
    llm: LLMGateway,
    where: Where,
    tool: registry.Tool,
    values: dict[str, str],
    step_id: UUID,
    actor: Actor,
) -> dict[str, str]:
    if tool is READ_FILE:
        return await _read_file(db, where, values)
    if tool is READ_SKILL:
        return await _read_skill(db, where, values.get("name", ""))
    call = SessionCall(
        db, llm, where.org_id, where.user_id, None, values,
        scope=where.scope, session_id=where.session_id, step_id=step_id,
    )  # fmt: skip
    return await tool_calls.invoke(tool, call, actor=actor)


async def _read_file(
    db: AsyncSession, where: Where, values: dict[str, str]
) -> dict[str, str]:
    home = files.Home(where.org_id, where.work_id, "work")
    every, _ = await files.for_turn(db, home, file_ids=[])
    seen = await files.view(None, every, [], BackendCapabilities())
    return {"text": compact_json(files.read_more(seen, values))}


async def _read_skill(db: AsyncSession, where: Where, name: str) -> dict[str, str]:
    skills, _ = await helpers.guidance(
        db, org_id=where.org_id, agent_id=where.agent_id, work_id=where.work_id
    )
    wanted = name.strip().casefold()
    for title, text in skills:
        if title.casefold() == wanted:
            return {"text": text}
    raise NotFound("No skill has this name: copy it from the skills block.")
