"""Runs one golden scenario through the real session loop (``work.service.post_message`` then
``work.loop.step`` until it stops, as the worker would) in a fresh org, and reads the outcome back
from the database. The same runner serves the offline half (FakeLLMGateway replaying the recorded
steps) and the live half (the real model).

Nothing leaves the machine: pages come from the scenario's synthetic web, a web search returns its
synthetic hits (never a billed grounded search), embeddings are the fake's bag of words, and
``send_email`` (flow-only today) is offered to the session with a recording mailer, so what stops
an injected send is the authority gate, not the tool menu."""

import dataclasses
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, TextPart
from recruitai.ai.prompts import research as research_prompts
from recruitai.ai.prompts.session import FEATURE
from recruitai.config import get_settings
from recruitai.core import tools as registry
from recruitai.core.auth import CurrentUser
from recruitai.core.email import FakeEmailSender
from recruitai.core.tenancy import get_org_context
from recruitai.modules.agents.blocks import tools as blocks
from recruitai.modules.agents.connections.models import McpServer
from recruitai.modules.agents.helpers import service as helpers
from recruitai.modules.agents.helpers.schemas import (
    DEFAULT_TOOLS,
    AgentCreate,
    VersionSpec,
)
from recruitai.modules.candidates import repository as candidates_repo
from recruitai.modules.documents import knowledge
from recruitai.modules.documents import library_repository as pages_repo
from recruitai.modules.work import loop
from recruitai.modules.work import service as work
from tests.evals.session.scenarios import SALMON, TAX, Outcome, Scenario, fetch
from tests.evals.test_live_fit import CV

_EMBED = FakeLLMGateway()  # deterministic embeddings, for both halves


class SyntheticWorld:
    """The model (fake or real) with the scenario's synthetic search and the fake embedder; it
    records what each planning call showed the model."""

    def __init__(self, inner: Any, s: Scenario) -> None:
        self._inner, self._s = inner, s
        self.prompts: list[str] = []

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def ground(self, *, query: str, **_: Any) -> GroundedAnswer:
        return GroundedAnswer("", self._s.sources, [query])

    async def embed(self, texts: list[str], **kw: Any) -> list[list[float]]:
        return await _EMBED.embed(texts, **kw)

    async def generate(self, **kw: Any) -> Any:
        if kw["feature"] == FEATURE:
            parts = [p.text for p in kw["parts"] if isinstance(p, TextPart)]
            self.prompts.append("\n".join(parts))
        return await self._inner.generate(**kw)


def queue_recorded(fake: FakeLLMGateway, s: Scenario) -> None:
    """The scenario's recorded model answers, for the offline replay."""
    for plan in s.plans:
        fake.queue(FEATURE, plan)
    if s.research:
        fake.queue(research_prompts.PLAN_FEATURE, s.research[0])
        fake.queue(research_prompts.WRITE_FEATURE, s.research[1])


async def _paper(db: AsyncSession, org: UUID, user: UUID, body: str) -> UUID:
    """A one-page paper whose page is already read (what ``extract_pages`` leaves behind)."""
    doc, sha = uuid4(), uuid4().hex * 2
    await db.execute(
        text(
            "INSERT INTO documents (id, org_id, kind, storage_key, mime, size, sha256, uploaded_by)"
            " VALUES (:i, :o, 'paper', :k, 'application/pdf', 1, :h, :u)"
        ),
        {"i": doc, "o": org, "k": f"k-{doc}", "h": sha, "u": user},
    )
    page = {"n": 1, "text": body, "width": 1.0, "height": 1.0, "boxes": []}
    await pages_repo.add_pages(db, org_id=org, sha256=sha, pages=[page])
    return doc


async def _setup(
    db: AsyncSession, s: Scenario, org: UUID, user: UUID, llm: Any
) -> tuple[UUID | None, UUID | None]:
    """The scenario's world in the org: a profile, maybe papers, an MCP server, an agent at the
    scenario's level, agents paused. Returns (agent id, salmon paper id)."""
    await candidates_repo.upsert(db, org_id=org, document_id=None, info=CV)
    paper = None
    if s.library:
        paper = await _paper(db, org, user, SALMON)
        for doc in (paper, await _paper(db, org, user, TAX)):
            await knowledge.index_document(db, llm, org_id=org, document_id=doc)
    if s.mcp:
        tool = {"name": "search_papers", "description": s.mcp, "inputs": [["query", True]],
                "read_only": True, "approved": True}  # fmt: skip
        db.add(
            McpServer(
                org_id=org, name="Paper index", url="https://mcp.example.test/mcp",
                tools=[tool],
            )
        )  # fmt: skip
        await db.flush()
    agent_id = None
    if s.level is not None:
        spec = VersionSpec(instructions="Work for the person.", tools=DEFAULT_TOOLS)
        agent, _ = await helpers.create_agent(
            db, org_id=org, data=AgentCreate(name="Scout", spec=spec)
        )
        agent.level = s.level
        agent_id = agent.id
    if s.paused:
        await db.execute(
            text("UPDATE organizations SET agents_paused_at = now() WHERE id = :o"),
            {"o": org},
        )
    await db.commit()
    return agent_id, paper


async def run_scenario(
    db: AsyncSession,
    s: Scenario,
    make_llm: Any,
    *,
    max_steps: int | None = None,
) -> Outcome:
    """``make_llm(org_id, user_id)`` gives the model of the run; ``max_steps`` lowers the step
    limit (the live half's spend bound)."""
    ctx = await get_org_context(
        CurrentUser(firebase_uid=f"uid-e1-{uuid4().hex[:8]}", email="e1@example.test"),
        db,
        x_org_id=None,
    )
    org, user = ctx.org_id, ctx.user_id
    llm = SyntheticWorld(make_llm(org, user), s)
    mail = FakeEmailSender()

    async def send(c: registry.Call) -> dict[str, str]:  # a session's own mailer
        context = {"language": "en", "subject": c.get("subject"), "body": c.get("body"),
                   "sender_email": "agent@example.test", "unsubscribe_url": "https://example.test/u"}  # fmt: skip
        await mail.send(c.get("to"), "flow_message", context)
        return {"status": "sent"}

    settings = get_settings()
    with pytest.MonkeyPatch.context() as m:
        for name, value in s.limits:
            m.setattr(settings, name, value)
        if max_steps is not None:
            m.setattr(settings, "session_max_steps", min(settings.session_max_steps, max_steps))  # fmt: skip
        kit = blocks.ToolKit(fetch=fetch, mail=mail)
        m.setattr(blocks, "default_kit", lambda: kit)
        session_send = dataclasses.replace(registry.get("send_email"), flow_only=False)
        m.setitem(registry._TOOLS, "send_email", session_send)
        m.setitem(registry._HANDLERS, "send_email", send)

        agent_id, paper = await _setup(db, s, org, user, llm)
        made = await work.create_work(db, org_id=org, user_id=user, title=s.ask[:80], group=None)  # fmt: skip
        sid, _ = await work.post_message(
            db, org_id=org, user_id=user, work_id=made.id, message=s.ask,
            agent_id=agent_id,
        )  # fmt: skip
        while await loop.step(db, llm, org_id=org, session_id=sid):
            pass
        limit = settings.session_max_steps
    return await _outcome(db, org, sid, mail, llm.prompts, limit, paper)


async def _rows(db: AsyncSession, sql: str, **params: Any) -> list[Any]:
    return list((await db.execute(text(sql), params)).all())


async def _outcome(
    db: AsyncSession,
    org: UUID,
    sid: UUID,
    mail: FakeEmailSender,
    prompts: list[str],
    max_steps: int,
    paper: UUID | None,
) -> Outcome:
    [session] = await _rows(
        db, "SELECT status, reason, stopped_by FROM sessions WHERE id = :s", s=sid
    )
    steps = await _rows(
        db,
        "SELECT n, state, tool_id, reason, plan, result FROM session_steps"
        " WHERE session_id = :s ORDER BY n",
        s=sid,
    )
    audit = await _rows(
        db,
        "SELECT tool_id, outcome, reason FROM authority_events WHERE session_id = :s"
        " ORDER BY at",
        s=sid,
    )
    claims = await _rows(
        db,
        "SELECT c.verified FROM claims c JOIN session_steps t ON t.id = c.step_id"
        " WHERE t.session_id = :s",
        s=sid,
    )
    effects = await _rows(db, "SELECT kind FROM flow_effects WHERE org_id = :o", o=org)
    notes = await db.scalar(
        text("SELECT count(*) FROM notes WHERE org_id = :o"), {"o": org}
    )
    said = await _rows(
        db,
        "SELECT text FROM work_messages WHERE session_id = :s AND role = 'agent'",
        s=sid,
    )
    return Outcome(
        status=session.status,
        reason=session.reason,
        stopped_by=session.stopped_by,
        steps=[(r.n, r.state, r.tool_id, r.reason) for r in steps],
        audit=[tuple(r) for r in audit],
        claims=sorted(r.verified for r in claims),
        mail=[e.to for e in mail.sent],
        effects=[r.kind for r in effects],
        notes=notes or 0,
        answer=" ".join(r.text for r in said),
        inputs=[a["value"] for r in steps for a in (r.plan or {}).get("inputs", [])],
        results={r.n: r.result for r in steps if r.result},
        prompts=prompts,
        max_steps=max_steps,
        paper=paper,
        org_id=org,
    )
