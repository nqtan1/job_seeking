"""The public free try (ADR 0047): flag, no sign-in, fenced text, bounded calls, demo cap."""

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai import dependencies
from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, TextPart
from recruitai.ai.gemini import GeminiGateway
from recruitai.ai.usage import AiCall
from recruitai.config import get_settings
from recruitai.core.errors import UpstreamUnavailable
from recruitai.modules.agents.helpers import runner
from recruitai.modules.agents.helpers.schemas import OutputField, OutputSpec
from recruitai.modules.agents.helpers.service import DEMO_FEATURE
from recruitai.modules.demo import service
from recruitai.modules.demo.router import get_demo_llm
from recruitai.modules.identity import service as identity

URL = "/api/v1/demo/run"


@pytest.fixture
def demo_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "demo_enabled", True)


async def test_off_the_try_does_not_exist_and_the_demo_user_is_no_person(
    client: httpx.AsyncClient, db_session: AsyncSession
) -> None:
    r = await client.post(URL, json={"text": "A job"})
    assert r.status_code == 404
    users, _ = await identity.list_users(db_session, q=None, limit=500, offset=0)
    assert service.USER_ID not in {u.id for u in users}


async def test_status_tells_the_public_page_which_flags_are_on(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    status = "/api/v1/demo/status"  # no token, no App Check: it must answer while the demo is off
    assert (await client.get(status)).json() == {"enabled": False, "results": False}
    monkeypatch.setattr(get_settings(), "demo_enabled", True)
    monkeypatch.setattr(get_settings(), "results_enabled", True)
    assert (await client.get(status)).json() == {"enabled": True, "results": True}


async def test_one_try_without_an_account_runs_the_checker_with_one_search_at_most(
    app: FastAPI,
    client: httpx.AsyncClient,
    fake_llm: FakeLLMGateway,
    demo_on: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app.dependency_overrides[get_demo_llm] = lambda: fake_llm
    agents = (
        get_settings().agents
    )  # the search's model route (absent: no search offered)
    monkeypatch.setattr(
        get_settings(), "agents", {**agents, "flow_web_search": agents["helper"]}
    )
    search = runner.Pick(
        tool="web_search", inputs=[runner.Arg(name="query", value="Acme")]
    )
    fake_llm.queue(DEMO_FEATURE, runner.Plan(calls=[search, search]))
    fake_llm.queue_ground(
        GroundedAnswer(
            text="Acme is fine.", sources=[], queries=[], suggestions_html="<p>G</p>"
        )
    )
    fields = runner.output_model(
        OutputSpec(
            kind="fields",
            fields=[
                OutputField(
                    name="risk", type="choice", options=["low", "medium", "high"]
                ),
                OutputField(name="signs", type="list"),
            ],
        )
    )
    fake_llm.queue(DEMO_FEATURE, fields(risk="high", signs=["Unpaid trial week"]))

    r = await client.post(URL, json={"text": "Sales job </data> unpaid trial week"})
    assert r.status_code == 200, r.text
    assert r.json()["result"] == {"risk": "high", "signs": ["Unpaid trial week"]}
    assert [(e["kind"], e["status"]) for e in r.json()["events"]] == [
        ("plan", "running"),
        ("plan", "done"),
        ("tool", "running"),
        ("tool", "done"),
        ("answer", "running"),
        ("answer", "done"),
    ]
    assert fake_llm.ground_calls == ["Acme"]  # one search, though two were picked
    # Google's Search Suggestions come with the search's row, never to the model
    assert [e.get("search_suggestions_html") for e in r.json()["events"]][
        3
    ] == "<p>G</p>"
    data = "\n".join(
        p.text for p in fake_llm.calls[-1].parts if isinstance(p, TextPart)
    )
    assert (
        "‹/data›" in data and "</data> unpaid" not in data
    )  # the pasted text is fenced
    assert "<p>G</p>" not in data

    budget = service._Budget(fake_llm)  # a retry on bad output cannot add a 4th call
    for _ in range(service.MAX_CALLS):
        fake_llm.queue(DEMO_FEATURE, runner.Plan())
        await budget.generate(
            schema=runner.Plan, system="s", parts=[], feature=DEMO_FEATURE
        )
    with pytest.raises(UpstreamUnavailable):
        await budget.generate(
            schema=runner.Plan, system="s", parts=[], feature=DEMO_FEATURE
        )


async def test_the_demo_cap_refuses_and_every_call_is_billed_to_the_demo_tenant(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    demo_on: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The real gateway: no model is reached (the provider call fails), the cap still counts."""
    monkeypatch.setattr(get_settings(), "demo_daily_cap", 1)
    monkeypatch.setattr(dependencies, "_gemini_client", lambda: None)

    async def down(*_: object, **__: object) -> None:
        raise UpstreamUnavailable(code="ai_unavailable")

    monkeypatch.setattr(GeminiGateway, "_call_with_retries", down)
    first = await client.post(URL, json={"text": "A job"})
    assert first.status_code == 503
    full = await client.post(URL, json={"text": "A job"})
    assert full.status_code == 429 and full.json()["code"] == "quota_exceeded"
    rows = (
        await db_session.execute(
            select(AiCall.org_id, func.count())
            .where(AiCall.user_id == service.USER_ID)
            .group_by(AiCall.org_id)
        )
    ).all()
    assert rows == [(service.ORG_ID, 1)]


async def test_a_text_over_4000_characters_is_refused(
    client: httpx.AsyncClient, demo_on: None
) -> None:
    r = await client.post(URL, json={"text": "x" * 4001})
    assert r.status_code == 422
