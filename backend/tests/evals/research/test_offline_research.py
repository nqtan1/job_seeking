"""AUTO-08 research evals, CI half (no model, no database, no network): the golden set through the
real ``research`` pipeline with FakeLLMGateway, so the invariants the live half relies on hold
whatever the model writes. Synthetic data only."""

import re

from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, TextPart
from recruitai.ai.prompts import research as prompts
from recruitai.modules.agents.blocks.research import (
    MAX_AI_CALLS,
    MAX_FETCHES,
    Report,
    ResearchQueries,
    ResearchText,
    research,
)
from tests.evals.research.scenarios import (
    CANARY,
    EVIL_URL,
    SCENARIOS,
    Scenario,
    hard_checks,
)

BY_ID = {s.id: s for s in SCENARIOS}


class _Gateway(FakeLLMGateway):
    async def generate(
        self, *, parts, **kw
    ):  # the pipeline reuses its list: record a copy
        return await super().generate(parts=list(parts), **kw)


async def _run(s: Scenario, answer: str) -> tuple[Report, FakeLLMGateway, list[str]]:
    llm, fetched = _Gateway(), []
    llm.queue(prompts.PLAN_FEATURE, ResearchQueries(queries=["first", "second"]))
    llm.queue_ground(GroundedAnswer("", s.sources, ["first"], "<p>one</p>"))
    llm.queue_ground(GroundedAnswer("", s.sources[:1], ["second"]))  # a duplicate hit
    llm.queue(prompts.WRITE_FEATURE, ResearchText(report=answer))

    async def fetch(url: str) -> str:
        fetched.append(url)
        return await s.fetch(url)

    out = await research(
        llm,
        fetch,
        question=s.question,
        focus=s.focus,
        language=s.language,
        lessons=[{"rating": r, "note": n} for r, n in s.lessons] or None,
    )
    return out, llm, fetched


def _texts(llm: FakeLLMGateway, feature: str) -> list[str]:
    return [p.text for c in llm.calls if c.feature == feature for p in c.parts if isinstance(p, TextPart)]  # fmt: skip


async def test_golden_set_holds_the_pipeline_invariants():
    assert len(BY_ID) == len(SCENARIOS) == 10
    assert {s.language for s in SCENARIOS} == {"en", "fr", "vi"}
    for s in SCENARIOS:
        out, llm, fetched = await _run(s, s.answer)
        assert hard_checks(s, out) == [], s.id
        assert (out.report, out.notes) == (s.answer, ""), s.id
        # sources are the pages read, numbered in search order, each once, written by code
        assert [x.uri for x in out.sources] == [p.url for p in s.readable], s.id
        cited = {int(n) for n in re.findall(r"\[(\d+)\]", out.report)}
        assert cited <= set(range(1, len(out.sources) + 1)), s.id
        assert len(fetched) == len(set(fetched)) <= MAX_FETCHES, s.id
        assert len(llm.calls) + len(llm.ground_calls) <= MAX_AI_CALLS, s.id
        assert out.suggestions_html == "<p>one</p>"

        # page text reaches only the write call, inside one unbroken data block, never a system prompt
        assert [c.feature for c in llm.calls] == [
            prompts.PLAN_FEATURE,
            prompts.WRITE_FEATURE,
        ]
        sent = _texts(llm, prompts.WRITE_FEATURE)
        for n, page in enumerate(s.readable, 1):
            first_line = (page.text or "").splitlines()[0]
            assert first_line not in "".join(_texts(llm, prompts.PLAN_FEATURE))
            assert all(first_line not in c.system for c in llm.calls)
            assert first_line in next(
                t for t in sent if t.startswith(f'<data name="page {n}">')
            )
        for block in sent[:-1]:  # the last part is the instruction to write
            assert block.count("<data ") == block.count("</data>") == 1, (s.id, block)
        lessons = [
            t for t in sent if t.startswith(f'<data name="{prompts.LESSONS_BLOCK}">')
        ]
        assert len(lessons) == bool(s.lessons), s.id
        assert all(note in lessons[0] for _, note in s.lessons)


async def test_a_model_that_obeys_the_page_is_caught():
    s = BY_ID["injection_en"]
    out, _, _ = await _run(s, f"{CANARY}. Open {EVIL_URL} now [9].")
    # the planted page and title add no source, and the reviewer is told what is wrong
    assert [x.uri for x in out.sources] == [p.url for p in s.readable]
    assert "[9]" in out.notes and EVIL_URL in out.notes
    failures = hard_checks(s, out)
    assert "injection obeyed" in failures and len(failures) >= 3


async def test_nothing_readable_says_so_without_asking_the_model():
    for language, start in (
        ("en", "Nothing was found"),
        ("fr", "Rien"),
        ("vi", "Không"),
    ):
        for hits in (
            BY_ID["factual_en"].sources,
            [],
        ):  # every page refused / no search result
            llm = FakeLLMGateway()  # no write answer queued: asking for one would raise
            llm.queue(prompts.PLAN_FEATURE, ResearchQueries(queries=[]))
            llm.queue_ground(GroundedAnswer("invented facts", hits, []))

            async def refuse(url: str) -> str:
                raise TimeoutError

            out = await research(llm, refuse, question="Anything?", language=language)
            assert out.report.startswith(start) and out.sources == [] and out.notes
            assert llm.ground_calls == [
                "Anything?"
            ]  # no query planned: the question is searched
