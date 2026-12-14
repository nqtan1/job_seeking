"""The ``research_report`` block in a run, and the user's earlier feedback reaching the agents."""

from uuid import UUID

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, Source
from recruitai.ai.prompts import research as prompts
from recruitai.core import tools as registry
from recruitai.core.email import FakeEmailSender
from recruitai.modules.agents.blocks import tools
from recruitai.modules.agents.blocks.research import ResearchQueries, ResearchText
from recruitai.modules.agents.flows import engine
from tests.integration.test_agents import _create as agent
from tests.integration.test_flows import (
    BASE,
    TEXT,
    agent_node,
    edge,
    feature_of,
    input_node,
    make_flow,
    org_of,
    output_node,
    sent_text,
)


async def fetch(url: str) -> str:
    return "Solar power grew in 2025."


async def test_a_research_run_reports_its_own_sources_and_every_agent_hears_the_lessons(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    fake_llm: FakeLLMGateway,
    task_app,
    ada,
    monkeypatch: pytest.MonkeyPatch,
):
    org = await org_of(client, ada)
    mira = await agent(client, ada)
    i, a = input_node("question"), agent_node(mira)
    r = {"type": "tool", "id": str(UUID(int=7)), "tool": "research_report"}
    o = output_node("report", "sources", "notes", "summary")
    flow = await make_flow(
        client, ada, [i, r, a, o],
        [
            edge(i, r, {"question": "{{question}}"}),
            edge(r, a, {"notes": "{{report}}"}),
            edge(r, o, {"report": "{{report}}", "sources": "{{sources}}", "notes": "{{notes}}"}),
            edge(a, o, {"summary": "{{text}}"}),
        ],
    )  # fmt: skip
    past: list[dict | None] = [{"lessons": [{"rating": 1, "note": "Keep <short>"}]}]
    asked: list[str] = []

    async def lessons(call: registry.Call) -> dict | None:
        asked.append(call.get("flow_id"))
        return past[0]

    monkeypatch.setitem(registry._READERS, "lessons", lessons)
    quota_checked: list[bool] = []
    ground = fake_llm.ground

    async def spy(**kw):
        quota_checked.append(not kw["continuation"])
        return await ground(**kw)

    monkeypatch.setattr(fake_llm, "ground", spy)

    async def run() -> dict:
        fake_llm.queue(prompts.PLAN_FEATURE, ResearchQueries(queries=["solar 2025"]))
        fake_llm.queue_ground(
            GroundedAnswer("x", [Source("IEA", "https://iea.test/solar")], [], "<g/>")
        )
        fake_llm.queue(
            prompts.WRITE_FEATURE,
            ResearchText(report="It grew [1]. Also https://made.up.test/ [2]."),
        )
        fake_llm.queue(feature_of(mira), TEXT(text="ok"))
        started = await client.post(
            f"{BASE}/flows/{flow['id']}/runs",
            headers=ada,
            json={"inputs": {"question": "How did solar do?"}},
        )
        assert started.status_code == 202, started.text
        run_id = started.json()["id"]
        await engine.execute(
            db_session, fake_llm, org_id=org, run_id=UUID(run_id),
            kit=tools.ToolKit(fetch=fetch, mail=FakeEmailSender()),
        )  # fmt: skip
        return (await client.get(f"{BASE}/flow-runs/{run_id}", headers=ada)).json()

    done = await run()

    assert done["status"] == "done", done
    assert done["result"]["sources"] == "1. IEA: https://iea.test/solar"
    assert "[2]" in done["result"]["notes"] and "made.up" in done["result"]["notes"]
    step = next(s for s in done["steps"] if s["node_id"] == r["id"])
    assert step["output"]["search_suggestions_html"] == "<g/>"
    assert quota_checked == [True] and asked == [flow["id"]] * 2
    write, answer = fake_llm.calls[-2:]
    for call in (write, answer):
        assert prompts.LESSONS_BLOCK in sent_text(call)
        assert "liked: Keep ‹short›" in sent_text(call)

    past[0] = None
    assert (await run())["status"] == "done"
    for call in fake_llm.calls[-2:]:
        assert prompts.LESSONS_BLOCK not in sent_text(call)
