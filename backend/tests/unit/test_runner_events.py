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


async def test_a_run_opens_at_most_max_pages_besides_its_other_tools():
    llm = FakeLLMGateway()
    urls = [f"https://example.test/{n}" for n in range(runner.MAX_PAGES + 1)]
    pages = [
        runner.Pick(tool="read_page", inputs=[runner.Arg(name="url", value=u)])
        for u in urls
    ]
    search = runner.Pick(
        tool="web_search", inputs=[runner.Arg(name="query", value="Acme")]
    )
    llm.queue("t", runner.Plan(calls=[*pages, search, search, search]))
    llm.queue("t", runner.TextResult(text="ok"))
    spec = VersionSpec(
        instructions="Check.", tools=["web_search", "read_page"], run_tools=True,
        inputs=[{"name": "notes", "label": "Notes"}], output=OutputSpec(kind="text"),
    )  # fmt: skip
    used: list[str] = []

    async def use(tool: registry.Tool, values: dict[str, str]) -> dict[str, str]:
        used.append(tool.id)
        return {"text": "x"}

    await runner.run(
        llm, spec, values={"notes": ", ".join(urls)}, context={}, feature="t",
        tools=[registry.get(t) for t in spec.tools], use=use,
    )  # fmt: skip
    assert used.count("read_page") == runner.MAX_PAGES
    assert used.count("web_search") == runner.MAX_PICKS
    assert "read_page does not count" in llm.calls[0].system
