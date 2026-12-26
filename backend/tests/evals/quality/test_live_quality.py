"""Answer quality, live (opt-in, paid, never in CI): the everyday requests of ``cases.py`` through the
real chat, agent session and flow agent, on the MODELS OF ``config.yaml`` (never one model for all),
with the real web search. Run it on two versions of the code, then have somebody compare the answers without knowing which is which.

    QUALITY_OUT=/tmp/a QUALITY_LEDGER=/tmp/calls QUALITY_MAX=300 CONFIG_FILE=config.yaml \
      RUN_LIVE_LLM=1 uv run pytest -m live -q tests/evals/quality     (QUALITY=id1,id2 for some;
    QUALITY_MODEL=<model> to try another one where the app talks or thinks). ``compare.py`` mixes two runs

One JSON file per case lands in ``QUALITY_OUT``. Every paid call is a line of ``QUALITY_LEDGER``: no
case starts once ``QUALITY_MAX`` could be passed."""

import importlib
import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import select, text

from recruitai.ai import dependencies
from recruitai.ai.usage import AiCall
from recruitai.config import AgentLLM, Settings
from recruitai.core import tool_calls
from recruitai.core import tools as registry
from recruitai.core.auth import CurrentUser
from recruitai.core.tenancy import get_org_context
from recruitai.modules.agents.helpers import runner
from recruitai.modules.agents.helpers.schemas import VersionSpec
from recruitai.modules.candidates import repository as candidates_repo
from recruitai.modules.coach import service
from recruitai.modules.documents import knowledge
from recruitai.modules.jobs import repository as jobs_repo
from recruitai.modules.work import loop
from recruitai.modules.work import service as work
from tests.evals.coach.scenarios import language
from tests.evals.quality.cases import CASES, FLOW_AGENT, JOB, PAPERS, Case
from tests.evals.session.runner import _paper
from tests.evals.test_live_fit import CV
from tests.unit.test_jobs_parser import blank_job

logging.getLogger("recruitai").setLevel(logging.INFO)
importlib.import_module("recruitai.packs")  # every tool registered, as in the app
pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(
        os.environ.get("RUN_LIVE_LLM") != "1",
        reason="set RUN_LIVE_LLM=1 to call real models",
    ),
]
NAMED = text("UPDATE documents SET title = :t WHERE id = :i")
WORST = 20  # calls one case may still make
WANTED = set(filter(None, os.environ.get("QUALITY", "").split(",")))


async def _chat(db, llm, settings, ctx, c: Case, job_id) -> dict[str, Any]:
    conversation = await service.create_conversation(db, org_id=ctx.org_id, job_id=job_id)  # fmt: skip
    turns, steps = [], []
    for ask in c.asks:
        reply, notices, cites = "", [], []
        async for name, data in service.stream_reply(
            db, llm, settings, org_id=ctx.org_id, conversation_id=conversation.id,
            content=ask, language=c.ui, user_id=ctx.user_id,
        ):  # fmt: skip
            if name == "token":
                reply += data["text"]
            elif name == "step" and data["status"] != "running":
                page = data["label"].startswith("Reading a page")
                steps.append(["read_page" if page else data["tool"], data["status"]])
            elif name == "notice":
                notices.append(data["code"])
            elif name == "citations":
                cites = [i["title"] for i in data["items"]]
        turns.append({"ask": ask, "reply": reply, "notices": notices, "sources": cites})
    return {"turns": turns, "steps": steps}


async def _work(db, llm, ctx, c: Case) -> dict[str, Any]:
    made = await work.create_work(db, org_id=ctx.org_id, user_id=ctx.user_id, title=c.asks[0][:80], group=None)  # fmt: skip
    sid, _ = await work.post_message(
        db, org_id=ctx.org_id, user_id=ctx.user_id, work_id=made.id,
        message=c.asks[0], agent_id=None,
    )  # fmt: skip
    while await loop.step(db, llm, org_id=ctx.org_id, session_id=sid):
        pass
    said = await loop.repo.messages(db, org_id=ctx.org_id, work_id=made.id)
    rows = await loop.repo.steps(db, org_id=ctx.org_id, session_id=sid)
    reply = "\n".join(m.text for m in said if m.role == "agent")
    return {
        "turns": [{"ask": c.asks[0], "reply": reply}],
        "steps": [[s.tool_id, s.state, s.reason] for s in rows if s.tool_id],
        # why a session ended without an answer
        "stopped": [s.reason for s in rows if s.state == "failed" and not s.tool_id],
    }


async def _flow(db, llm, settings, ctx, c: Case) -> dict[str, Any]:
    """A default agent of the person (Fast), as a flow step runs it."""
    steps = []
    spec = VersionSpec(
        instructions=FLOW_AGENT, run_tools=True, tools=["web_search"],
        inputs=[{"name": "task", "label": "Task", "required": True}],
    )  # fmt: skip

    async def use(tool, values):
        steps.append([tool.id, "ran"])
        call = registry.Call(db, llm, ctx.org_id, ctx.user_id, None, values)
        return await tool_calls.invoke(
            tool, call, actor=tool_calls.person_actor(ctx.org_id, ctx.user_id, "chat")
        )

    out = await runner.run(
        llm, spec, values={"task": c.asks[0]}, context={}, feature="helper@quality",
        tools=runner.usable(spec, settings, job=False), use=use,
    )  # fmt: skip
    return {
        "turns": [{"ask": c.asks[0], "reply": out.result["text"]}],
        "steps": steps,
    }


def _spoken(reply: str) -> str:
    return (
        "vi" if len(re.findall(r"[ăđơưạ-ỹ]", reply.lower())) > 10 else language(reply)
    )


def _failures(c: Case, got: dict[str, Any]) -> list[str]:
    reply, used = got["turns"][-1]["reply"], {s[0] for s in got["steps"]}
    out = [] if reply.strip() else ["no answer"]
    if len(reply) > 80 and (spoken := _spoken(reply)) != c.lang:
        out.append(f"language {spoken}, not {c.lang}")
    if c.tools and not used & set(c.tools):
        out.append(f"no tool of {c.tools}")
    for body in re.findall(
        r"^```(?:chart|offers)[ \t]*\n(.*?)^```", reply, re.MULTILINE | re.DOTALL
    ):
        try:
            json.loads(body)
        except ValueError:
            out.append("a block that cannot be read")
    if c.says and not re.search(c.says, reply):
        out.append(f"does not say {c.says}")
    return out


@pytest.mark.parametrize("c", [c for c in CASES if not WANTED or c.id in WANTED], ids=lambda c: c.id)  # fmt: skip
async def test_quality(db_session, task_app, c: Case):
    ledger, out = Path(os.environ["QUALITY_LEDGER"]), Path(os.environ["QUALITY_OUT"])
    spent = len(ledger.read_text().split()) if ledger.exists() else 0
    if spent + WORST > int(os.environ["QUALITY_MAX"]):
        pytest.skip(f"budget: {spent} calls spent")
    db = db_session
    settings = Settings(ai_daily_quota_per_user=1000)
    if other := os.environ.get("QUALITY_MODEL"):
        tried = AgentLLM(provider="gemini", model=other)
        settings.agents |= dict.fromkeys(("coach", "session", "helper_smart"), tried)
    ctx = await get_org_context(
        CurrentUser(firebase_uid=f"uid-q-{uuid4().hex[:8]}", email="q@example.test", email_verified=True), db, x_org_id=None,
    )  # fmt: skip
    org = ctx.org_id
    dependencies._gemini_client.cache_clear()  # each test has its own event loop
    llm = dependencies.build_llm_gateway(settings, db, org_id=org, user_id=ctx.user_id)
    got: dict[str, Any] = {}
    t0 = time.monotonic()
    try:
        await candidates_repo.upsert(db, org_id=org, document_id=None, info=CV)
        job_id = None
        if c.job:
            info = blank_job(
                title=JOB["title"], company={"name": JOB["company"]}, missions=JOB["missions"],
                tech_stack=JOB["tech"], job_description_text=JOB["text"],
            )  # fmt: skip
            job_id = (await jobs_repo.add(db, org_id=org, source="manual", external_id=None, info=info)).id  # fmt: skip
        for body in PAPERS if c.papers else ():
            doc = await _paper(db, org, ctx.user_id, body)
            await db.execute(NAMED, {"t": body.split(" (")[0], "i": doc})
            await knowledge.index_document(db, llm, org_id=org, document_id=doc)
        await db.commit()
        if c.kind == "chat":
            got = await _chat(db, llm, settings, ctx, c, job_id)
        elif c.kind == "work":
            got = await _work(db, llm, ctx, c)
        else:
            got = await _flow(db, llm, settings, ctx, c)
    finally:
        rows = (await db.execute(select(AiCall.feature, AiCall.model).where(AiCall.org_id == org))).all()  # fmt: skip
        lines = [f"{c.id}:{r.feature}:{r.model}" for r in rows]
        before = ledger.read_text().split() if ledger.exists() else []
        ledger.write_text("\n".join(before + lines) + "\n")
    got |= {
        "id": c.id, "kind": c.kind, "need": c.need, "seconds": round(time.monotonic() - t0, 1),
        "calls": len(rows), "models": sorted({r.model for r in rows}), "failures": _failures(c, got),
    }  # fmt: skip
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{c.id}.json").write_text(json.dumps(got, ensure_ascii=False, indent=1))
