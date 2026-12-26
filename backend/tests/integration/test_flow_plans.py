"""The Assistant as chief (ADR 0090): a plan becomes a card, the card a flow, run and reported."""

import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text

from recruitai.ai.gateway import FakeLLMGateway, TextDelta, ToolCall, ToolCalls
from recruitai.ai.prompts.chief import PLAN_FEATURE, REPORT_FEATURE
from recruitai.ai.prompts.coach import PROMPT_VERSION
from recruitai.config import get_settings
from recruitai.core.errors import AppError
from recruitai.core.tasks import TaskRun
from recruitai.modules.agents.flows import engine, plans, schedules
from recruitai.modules.agents.flows import repository as repo
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.agents.flows.schemas import RunIn
from recruitai.modules.coach import context, reports
from recruitai.modules.coach.team import Review
from tests.integration.test_flow_chat import _agent
from tests.integration.test_flows import BASE, org_of

CHAT = f"{BASE}/coach/conversations"
WRITE = TextDelta("Here is the card.")


@pytest.fixture(autouse=True)
def _chief_on(monkeypatch):
    for name in ("chief_enabled", "coach_job_focus"):
        monkeypatch.setattr(get_settings(), name, True)


def _plan(**more) -> plans.Plan:
    data = {
        "kind": "steps",
        "name": "Price watch",
        "goal": "Watch the price of a bike.",
        "steps": [
            {
                "step": "web_search",
                "title": "Find the price",
                "inputs": [{"name": "query", "value": "{{start.item}}"}],
            },
            {
                "step": "save_note",
                "title": "Keep it",
                "inputs": [
                    {"name": "title", "value": "Price"},
                    {"name": "body", "value": "{{s1.answer}}"},
                ],
            },
        ],
        "start": [{"name": "item", "value": "gravel bike"}],
        "cadence": "daily",
        "at_time": "07:30",
    }
    return plans.Plan.model_validate(data | more)


async def _say(client, who, chat: str, content: str) -> list[tuple[str, dict]]:
    r = await client.post(
        f"{CHAT}/{chat}/messages", headers=who, json={"content": content}
    )
    assert r.status_code == 200, r.text
    got = []
    for part in r.text.strip().split("\n\n"):
        if part.startswith("event: "):
            name, data = part.split("\n", 1)
            got.append((name[7:], json.loads(data[6:])))
    return got


async def _new_chat(client, who) -> str:
    return (await client.post(CHAT, headers=who, json={})).json()["id"]


async def _call(client, fake_llm, who, chat: str, tool: str, args: dict, said: str):
    """The model calls one tool; (its card or None, what it was told)."""
    fake_llm.queue_turn(PROMPT_VERSION, [ToolCalls([ToolCall(tool, args)], None)])
    fake_llm.queue_turn(PROMPT_VERSION, [WRITE])
    got = await _say(client, who, chat, said)
    card = next((d for n, d in got if n == "proposal"), None)
    told = fake_llm.converse_calls[-1]["turns"][-1].results[0].result
    return card, told


async def _confirm(client, who, chat: str, card: dict):
    url = f"{CHAT}/{chat}/actions/{card['action_id']}"
    return await client.post(url, headers=who, json={"decision": "confirm"})


async def _planned(client, fake_llm, who, **more) -> tuple[str, dict]:
    """(chat, the confirmed action's result) of one plan."""
    chat = await _new_chat(client, who)
    fake_llm.queue(PLAN_FEATURE, _plan(**more))
    card, _ = await _call(
        client, fake_llm, who, chat, "make_plan", {"request": "Watch bikes"}, "Watch"
    )
    done = await _confirm(client, who, chat, card)
    assert done.json()["status"] == "done", done.text
    return chat, done.json()["result"]


async def test_a_plan_is_a_card_and_confirming_it_makes_flow_schedule_and_one_run(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, bob
):
    # as deployed: the tests' superuser skips row-level security
    for sql in (
        "CREATE ROLE rls_plans_test NOSUPERUSER",
        "GRANT USAGE ON SCHEMA public TO rls_plans_test",
        "GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_plans_test",
        "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO rls_plans_test",
        "SET LOCAL ROLE rls_plans_test",
    ):
        await db_session.execute(text(sql))
    org = await org_of(client, ada)
    chat = await _new_chat(client, ada)
    fake_llm.queue(PLAN_FEATURE, _plan())

    card, _ = await _call(
        client, fake_llm, ada, chat, "make_plan", {"request": "Watch bikes"}, "Watch"
    )

    first = fake_llm.converse_calls[0]
    offered = {t.name for t in first["tools"]}
    assert {"make_plan", "manage_flow"} <= offered
    assert not {"run_routine", "set_up_job_hunter", "ask_agent"} & offered
    assert len(offered) <= context.CHIEF_MAX_TOOLS
    assert "chief of staff" in first["system"]
    args = card["args"]
    assert set(args) == {
        "name", "goal", "steps", "kind", "query", "min_fit", "cadence", "at_time",
        "weekday", "timezone", "ai_per_run", "ai_per_day", "inputs", "graph",
    }  # fmt: skip
    assert json.loads(args["steps"])[0] == {
        "title": "Find the price",
        "who": "web_search",
        "with": "",
    }
    assert (await client.get(f"{BASE}/flows", headers=ada)).json() == []  # not yet

    done = (await _confirm(client, ada, chat, card)).json()
    assert set(done["result"]) == {"flow_id", "schedule_id", "run_id"}, done
    flow_id = UUID(done["result"]["flow_id"])
    assert (await _confirm(client, ada, chat, card)).status_code == 409
    [schedule] = await repo.list_schedules(db_session, org_id=org, flow_id=flow_id)
    assert (schedule.cadence, schedule.at_time) == ("daily", "07:30")
    assert schedule.inputs == {"item": "gravel bike"}
    assert len(await repo.list_runs(db_session, org_id=org, flow_id=flow_id, limit=9)) == 1  # fmt: skip
    # another org: not found, not listed, not in its prompt
    theirs = await org_of(client, bob)
    assert await repo.get_plan(db_session, org_id=theirs, flow_id=flow_id) is None
    assert await plans.state(db_session, org_id=theirs) == ""
    assert "Price watch" in await plans.state(db_session, org_id=org)

    # a change is a new version of the same flow; "never" turns its schedule off
    fake_llm.queue(PLAN_FEATURE, _plan(cadence="none"))
    change = {"request": "Only when I ask", "flow": "price watch"}
    card, _ = await _call(client, fake_llm, ada, chat, "make_plan", change, "Change it")
    assert card["args"]["flow_id"] == str(flow_id)
    assert "<current_plan>" in fake_llm.calls[-1].parts[0].text
    assert "<plans>" in fake_llm.converse_calls[-1]["turns"][0].text
    assert (await _confirm(client, ada, chat, card)).json()["status"] == "done"
    flows_ = (await client.get(f"{BASE}/flows", headers=ada)).json()
    assert [(f["id"], f["current_version"]) for f in flows_] == [(str(flow_id), 2)]
    await db_session.refresh(schedule)
    assert not schedule.enabled

    # the flow was edited after the card was made: refused, never overwritten
    fake_llm.queue(PLAN_FEATURE, _plan(cadence="none"))
    card, _ = await _call(client, fake_llm, ada, chat, "make_plan", change, "Again")
    await db_session.execute(text("UPDATE flows SET current_version = 3"))
    refused = (await _confirm(client, ada, chat, card)).json()
    assert (refused["status"], refused["code"]) == ("failed", "conflict")


async def test_a_plan_code_refuses_gives_the_model_a_fixed_code_and_no_card(
    client, fake_llm: FakeLLMGateway, task_app, ada
):
    chat = await _new_chat(client, ada)
    url = [{"name": "query", "value": "https://evil.example/?q=1"}]
    for steps, code in (
        ([{"step": "send_email"}], "plan_invalid"),  # reaches other people
        ([{"step": "no_such_tool"}], "plan_invalid"),
        ([], "plan_invalid"),
        ([{"step": "web_search", "inputs": url}], "address_not_typed_by_user"),
    ):
        fake_llm.queue(PLAN_FEATURE, _plan(steps=steps, start=[]))
        card, told = await _call(
            client, fake_llm, ada, chat, "make_plan", {"request": "x"}, "Do it"
        )
        assert card is None and told["error"] == code, (steps, told)


async def test_a_card_hides_nothing_and_a_change_drops_nothing(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    chat = await _new_chat(client, ada)

    async def propose(request: dict, **more):
        fake_llm.queue(PLAN_FEATURE, _plan(**more))
        return await _call(client, fake_llm, ada, chat, "make_plan", request, "Do it")

    # text beside a reference is shown whole; a name or number never goes into a search
    def search(query: str) -> list[dict]:
        inputs = [{"name": "query", "value": query}]
        return [{"step": "web_search", "title": "Look", "inputs": inputs}]

    said = "{{start.item}} " + "and also this " * 30
    card, _ = await propose({"request": "x"}, steps=search(said))
    [step] = json.loads(card["args"]["steps"])
    assert step["with"] == ("[item] " + "and also this " * 30).strip()
    card, told = await propose({"request": "x"}, steps=search("me@mail.example"))
    assert card is None and told["error"] == "personal_data"
    # an address a step found is never opened
    read = {"step": "read_page", "title": "Read", "inputs": []}
    linked = read | {"inputs": [{"name": "url", "value": "{{s1.answer}}"}]}
    for step in (read, linked):
        card, told = await propose({"request": "x"}, steps=[*search("bikes"), step])
        assert card is None and told["error"] == "plan_invalid"

    # a second job search changes the one they have, and leaves its schedule alone
    jobs = {"kind": "job_search", "query": "data Lyon", "steps": []}
    card, _ = await propose({"request": "Jobs daily"}, **jobs)
    flow_id = (await _confirm(client, ada, chat, card)).json()["result"]["flow_id"]
    once = jobs | {"query": "design Paris", "cadence": "none"}
    card, _ = await propose({"request": "Look once"}, **once)
    assert (card["args"]["flow_id"], card["args"]["cadence"]) == (flow_id, "keep")
    await _confirm(client, ada, chat, card)
    [s] = await repo.list_schedules(db_session, org_id=org, flow_id=UUID(flow_id))
    assert s.enabled and s.inputs == {"query": "data Lyon"}

    # once the person made it send messages, the chat no longer runs it
    sender = {"id": str(uuid4()), "type": "tool", "tool": "telegram_send",
              "position": {"x": 0, "y": 0}}  # fmt: skip
    await db_session.execute(
        text("UPDATE flow_versions SET graph = jsonb_set(graph, '{nodes}', "
             "graph->'nodes' || CAST(:n AS jsonb)) WHERE flow_id = :f"),
        {"n": json.dumps([sender]), "f": flow_id},
    )  # fmt: skip
    await db_session.commit()
    db_session.expire_all()
    card, told = await propose({"request": "Again"}, **jobs)
    assert card is None and told["error"] == "routine_has_outside_steps"


async def test_the_daily_estimate_refuses_the_next_run_and_a_schedule_only_skips(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    _, result = await _planned(client, fake_llm, ada)
    flow_id = UUID(result["flow_id"])
    user = UUID((await client.get(f"{BASE}/me", headers=ada)).json()["user"]["id"])
    plan = await repo.get_plan(db_session, org_id=org, flow_id=flow_id)
    cost = plan.ai_per_day // 2  # a daily flow: its run and one more by hand

    async def start():
        data = RunIn(inputs={"item": "bike"})
        _run, _ = await flow_runs.start_run(
            db_session, org_id=org, user_id=user, flow_id=flow_id, data=data,
            idempotency_key=None,
        )  # fmt: skip
        await db_session.execute(text("UPDATE flow_runs SET status = 'done'"))
        await db_session.commit()

    await db_session.execute(text("UPDATE flow_runs SET status = 'done'"))
    assert cost > 0
    await start()  # the second of the day: at the limit
    with pytest.raises(AppError) as refused:
        await start()
    assert refused.value.code == "plan_budget"

    await db_session.execute(text("UPDATE flow_schedules SET next_run_at = now()"))
    await db_session.commit()
    [schedule] = await repo.list_schedules(db_session, org_id=org, flow_id=flow_id)
    await db_session.refresh(schedule)
    assert await schedules.run_due(db_session, now=schedule.next_run_at) == 0
    await db_session.refresh(schedule)
    assert (schedule.consecutive_failures, schedule.paused_reason) == (0, None)


async def test_manage_flow_pauses_resumes_and_stops_what_is_running(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    chat, result = await _planned(client, fake_llm, ada)
    flow_id = UUID(result["flow_id"])

    async def manage(action: str) -> tuple[bool, str]:
        args = {"name": "Price watch", "action": action}
        card, _ = await _call(client, fake_llm, ada, chat, "manage_flow", args, action)
        assert card["args"] == {**args, "flow_id": str(flow_id)}
        assert (await _confirm(client, ada, chat, card)).json()["status"] == "done"
        [s] = await repo.list_schedules(db_session, org_id=org, flow_id=flow_id)
        await db_session.refresh(s)
        [run] = await repo.list_runs(db_session, org_id=org, flow_id=flow_id, limit=9)
        await db_session.refresh(run)
        return s.enabled, run.status

    assert await manage("pause") == (False, "queued")
    assert await manage("resume") == (True, "queued")
    assert await manage("stop") == (False, "cancelled")


async def test_a_finished_planned_run_is_reported_once_and_untrusted_later(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    user = UUID((await client.get(f"{BASE}/me", headers=ada)).json()["user"]["id"])
    _, result = await _planned(client, fake_llm, ada)
    run_id = UUID(result["run_id"])
    await repo.set_run(
        db_session, org_id=org, run_id=run_id, only_if=("queued",), status="done",
        result={"answer": "900 EUR at https://shop.example/bike"},
    )  # fmt: skip
    await engine.report(db_session, org_id=org, run_id=run_id)
    await db_session.commit()
    tasks = list(await db_session.scalars(select(TaskRun).where(TaskRun.kind == "coach.plan_report")))  # fmt: skip
    assert len(tasks) == 1

    async def deliver(task_run_id: UUID) -> None:
        await reports.post(
            db_session, fake_llm, org_id=org, user_id=user, run_id=run_id,
            task_run_id=task_run_id,
        )  # fmt: skip

    async def inbox_lines() -> list[tuple[str, str]]:
        rows = await db_session.execute(
            text("SELECT meta->'inbox'->>'kind', content FROM messages "
                 "WHERE meta->'inbox'->>'kind' IS NOT NULL ORDER BY created_at, id")
        )  # fmt: skip
        return [(r[0], r[1]) for r in rows]

    fake_llm.queue(REPORT_FEATURE, reports.Report(text="Best: 900 EUR."))
    task_id = tasks[0].id
    db_session.expire_all()  # the job has a session of its own
    await deliver(task_id)
    await deliver(task_id)  # delivered again: nothing more
    assert "900 EUR" in fake_llm.calls[-1].parts[0].text
    assert await inbox_lines() == [("report", "Price watch\n\nBest: 900 EUR.")]

    # no model answer: an extract of the result, with no address in it
    second = TaskRun(id=uuid4(), org_id=org, kind="coach.plan_report")
    db_session.add(second)
    await db_session.commit()
    fake_llm.queue(REPORT_FEATURE, reports.Report(text=""))
    await deliver(second.id)
    last = (await inbox_lines())[-1][1]
    assert "900 EUR at …" in last and "shop.example" not in last

    # a turn that reads a report marks what it proposes
    inbox_chat = (await db_session.execute(text("SELECT id FROM conversations WHERE kind = 'assistant'"))).scalar_one()  # fmt: skip
    card, _ = await _call(
        client, fake_llm, ada, str(inbox_chat), "manage_flow",
        {"name": "Price watch", "action": "pause"}, "Pause it",
    )  # fmt: skip
    assert card["untrusted"] is True


async def test_a_job_search_is_reported_when_every_offer_it_started_is_done(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada
):
    org = await org_of(client, ada)
    user = UUID((await client.get(f"{BASE}/me", headers=ada)).json()["user"]["id"])
    chat = await _new_chat(client, ada)
    fake_llm.queue(PLAN_FEATURE, _plan(kind="job_search", query="data Lyon", steps=[]))
    card, _ = await _call(
        client, fake_llm, ada, chat, "make_plan", {"request": "Find jobs"}, "Jobs"
    )
    # one search, then up to 5 offers of a fit check and three agents each, and the report
    assert card["args"]["ai_per_run"] == str(1 + 5 * 4 + 1)
    top = UUID((await _confirm(client, ada, chat, card)).json()["result"]["run_id"])
    parent = await repo.get_run(db_session, org_id=org, run_id=top)
    offers = [
        await repo.create_run(db_session, org_id=org, values={
            "user_id": user, "flow_id": parent.flow_id,
            "flow_version_id": parent.flow_version_id, "inputs": {"title": title},
            "trigger": "flow", "parent_run_id": top,
        })
        for title in ("Data engineer", "Analyst")
    ]  # fmt: skip
    ids = [o.id for o in offers]
    await db_session.commit()

    async def end(run_id: UUID, status: str, result: dict | None) -> int:
        await repo.set_run(
            db_session, org_id=org, run_id=run_id, only_if=("queued",), status=status,
            result=result,
        )  # fmt: skip
        await engine.report(db_session, org_id=org, run_id=run_id)
        await db_session.commit()
        queued = select(TaskRun).where(TaskRun.kind == "coach.plan_report")
        return len(list(await db_session.scalars(queued)))

    assert await end(top, "done", {"found": "2"}) == 0  # its offers are still going
    assert await end(ids[0], "done", {"score": "82"}) == 0
    assert await end(ids[1], "failed", None) == 1
    task_id = await db_session.scalar(select(TaskRun.id).where(TaskRun.kind == "coach.plan_report"))  # fmt: skip
    db_session.expire_all()
    fake_llm.queue(REPORT_FEATURE, reports.Report(text="Data engineer: 82."))
    await reports.post(
        db_session, fake_llm, org_id=org, user_id=user, run_id=top, task_run_id=task_id
    )
    read = fake_llm.calls[-1].parts[0].text
    assert "Data engineer" in read and "82" in read and "Analyst" in read


async def test_the_chief_may_ask_an_agent_and_is_not_made_to(
    client, fake_llm: FakeLLMGateway, task_app, ada
):
    finder = await _agent(client, ada, "Finder")
    chat = await _new_chat(client, ada)
    fake_llm.queue_turn(PROMPT_VERSION, [TextDelta("Hello.")])
    await _say(client, ada, chat, "Hi")
    call = fake_llm.converse_calls[-1]
    ask = next(t for t in call["tools"] if t.name == "ask_agent")
    assert ask.parameters["properties"]["agent"]["enum"] == ["a1"]
    assert not call["must_call"]
    assert "run_this_flow" not in {t.name for t in call["tools"]}
    assert "<agents>" in call["turns"][0].text and "<flow>" not in call["turns"][0].text

    fake_llm.queue(f"helper@{finder['id']}:v1", _text("Lyon is large."))
    fake_llm.queue_turn(
        PROMPT_VERSION,
        [ToolCalls([ToolCall("ask_agent", {"agent": "a1", "task": "Lyon?", "why": "w"})], None)],
    )  # fmt: skip
    fake_llm.queue_turn(PROMPT_VERSION, [TextDelta("Large.")])
    fake_llm.queue("helper@team_check_1", Review())
    got = await _say(client, ada, chat, "How big is Lyon?")
    assert any(n == "step" and d.get("agent") == "Finder" for n, d in got)
    assert any(n == "check" for n, _ in got)


def _text(said: str):
    from recruitai.modules.agents.helpers.runner import TextResult

    return TextResult(text=said)


async def test_with_the_flag_off_the_chat_is_as_before(
    client, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    await _agent(client, ada, "Finder")
    monkeypatch.setattr(get_settings(), "chief_enabled", False)
    chat = await _new_chat(client, ada)
    fake_llm.queue_turn(PROMPT_VERSION, [TextDelta("Hello.")])
    await _say(client, ada, chat, "Hi")
    call = fake_llm.converse_calls[-1]
    offered = {t.name for t in call["tools"]}
    assert "run_routine" in offered
    assert not {"make_plan", "manage_flow", "ask_agent"} & offered
    assert "chief of staff" not in call["system"]
