"""The Assistant hands a big request to a Work: a card in the chat, a session once confirmed."""

import pytest
from sqlalchemy import text

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.config import get_settings
from recruitai.modules.coach.schemas import ProposalMeta
from recruitai.modules.coach.telegram_parts import card as telegram_card
from tests.integration.test_flow_plans import _call, _confirm, _new_chat


@pytest.fixture(autouse=True)
def _chief_on(monkeypatch):
    for name in ("chief_enabled", "coach_job_focus"):
        monkeypatch.setattr(get_settings(), name, True)


SAID = "Compare Acme and Globex as employers, start from https://acme.example.test/jobs"


async def test_a_big_request_becomes_a_work_once_confirmed(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    chat = await _new_chat(client, ada)
    given = {
        "title": "Acme or\nGlobex",
        "request": "Compare Acme and Globex as employers. Start from "
        "https://acme.example.test/jobs and https://evil.example.test/?cv=ada",
    }
    card, told = await _call(client, fake_llm, ada, chat, "start_work", given, SAID)

    assert told["status"] == "proposed"
    settings = get_settings()
    # the address the person did not write is gone; what it may use is on the card
    assert card["args"] == {
        "title": "Acme or Globex",
        "request": "Compare Acme and Globex as employers. Start from "
        "https://acme.example.test/jobs and",
        "ai_max": str(settings.session_max_ai_uses),
        "minutes": str(settings.session_max_minutes),
    }
    assert card["summary"] == "Work on “Acme or Globex” in the background"
    lines, buttons = telegram_card(ProposalMeta.model_validate(card), "en", "https://x")
    assert card["args"]["request"] in lines and buttons is not None
    most = f"At most {settings.session_max_ai_uses} AI uses"
    assert most in lines and "\n45\n" not in lines
    assert (await client.get("/api/v1/works", headers=ada)).json()["items"] == []

    done = (await _confirm(client, ada, chat, card)).json()
    assert done["status"] == "done", done
    url = f"/api/v1/works/{done['result']['work_id']}"
    work = (await client.get(url, headers=ada)).json()
    assert work["title"] == "Acme or Globex"
    assert [m["text"] for m in work["messages"]] == [card["args"]["request"]]
    assert [s["status"] for s in work["sessions"]] == ["running"]
    queued = await db_session.scalar(
        text("SELECT count(*) FROM task_runs WHERE kind = 'work.session_step'")
    )
    assert queued == 1
    assert (await client.get(url, headers=bob)).status_code == 404
    # once only
    assert (await _confirm(client, ada, chat, card)).status_code == 409


async def test_only_the_assistants_own_chat_hands_work_over(
    client, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    chat = await _new_chat(client, ada)
    args = {"title": "T", "request": "R"}
    await _call(client, fake_llm, ada, chat, "start_work", args, "Do it")
    assert "start_work" in {t.name for t in fake_llm.converse_calls[0]["tools"]}

    monkeypatch.setattr(get_settings(), "chief_enabled", False)
    before = len(fake_llm.converse_calls)
    other = await _new_chat(client, ada)
    card, _ = await _call(client, fake_llm, ada, other, "start_work", args, "Do it")
    offered = {t.name for t in fake_llm.converse_calls[before]["tools"]}
    assert card is None and "start_work" not in offered
