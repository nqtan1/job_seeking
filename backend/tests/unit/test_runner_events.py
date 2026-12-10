"""Step events (ADR 0045): a tool call that stops the step still closes its row in the trace."""

import importlib

import pytest

from recruitai.ai.gateway import FakeLLMGateway, QuotaExceeded
from recruitai.core import tools as registry
from recruitai.core.step_events import StepEvent
from recruitai.modules.agents.helpers import runner
from recruitai.modules.agents.helpers.schemas import OutputSpec, VersionSpec

importlib.import_module("recruitai.packs")  # registers web_search


async def test_a_tool_that_stops_the_step_still_ends_its_row_with_an_error():
    llm, events = FakeLLMGateway(), list[StepEvent]()
    search = runner.Pick(
        tool="web_search", inputs=[runner.Arg(name="query", value="Acme")]
    )
    llm.queue("t", runner.Plan(calls=[search]))
    spec = VersionSpec(
        instructions="Check the job.", tools=["web_search"], run_tools=True,
        output=OutputSpec(kind="text"),
    )  # fmt: skip

    async def use(tool: registry.Tool, values: dict[str, str]) -> dict[str, str]:
        raise QuotaExceeded()  # not a ToolFailed: the whole step stops

    async def on_event(event: StepEvent) -> None:
        events.append(event)

    with pytest.raises(QuotaExceeded):
        await runner.run(
            llm, spec, values={}, context={}, feature="t",
            tools=[registry.get("web_search")], use=use, on_event=on_event,
        )  # fmt: skip
    last = events[-1]
    assert (last.kind, last.tool, last.status) == ("tool", "web_search", "error")
    assert last.code == QuotaExceeded().code


async def test_tool_events_show_the_inputs_then_the_start_of_the_answer_clipped():
    llm, events = FakeLLMGateway(), list[StepEvent]()
    search = runner.Pick(
        tool="web_search", inputs=[runner.Arg(name="query", value="Acme\nParis")]
    )
    llm.queue("t", runner.Plan(calls=[search]))
    llm.queue("t", runner.TextResult(text="ok"))
    spec = VersionSpec(
        instructions="Check the job.", tools=["web_search"], run_tools=True,
        output=OutputSpec(kind="text"),
    )  # fmt: skip

    async def use(tool: registry.Tool, values: dict[str, str]) -> dict[str, str]:
        return {"title": "Acme\x00 hires", "summary": "x" * 400}

    async def on_event(event: StepEvent) -> None:
        events.append(event)

    await runner.run(
        llm, spec, values={}, context={}, feature="t",
        tools=[registry.get("web_search")], use=use, on_event=on_event,
    )  # fmt: skip
    running, done = [e for e in events if e.kind == "tool"]
    assert running.detail == "query: Acme Paris"  # one plain line
    assert done.detail is not None and len(done.detail) == runner.DETAIL_MAX
    assert done.detail.startswith("title: Acme hires · summary: xxx")
    assert done.detail.endswith("x…")
    assert all(e.detail is None for e in events if e.kind != "tool")
