"""The Procrastinate worker with the two things that cost money or leave the machine replaced, for
browser tests of the job radar: a scripted model (fit 38 for the Java offer, 74 for the data one,
86 otherwise) and a France Travail stand-in with three offers.

    uv run procrastinate --app=tests.e2e_worker.app worker
"""

# Set before recruitai is imported: it reads its Settings once, at import time (worker.py).
import os

# The isolated stack has no .env: switch on the features the browser tests cover.
for _flag in ("HELPERS_ENABLED", "CV_REVIEW_ENABLED", "DIARY_ENABLED"):
    os.environ.setdefault(_flag, "true")

from tests.app_role import sign_in_for_e2e

sign_in_for_e2e()

import asyncio
import json
from pathlib import Path
from typing import Any

from recruitai.ai import dependencies
from recruitai.ai.gateway import (
    FakeLLMGateway,
    GroundedAnswer,
    Part,
    Source,
    TextPart,
)
from recruitai.core.errors import UpstreamUnavailable
from recruitai.modules.agents.blocks import tools as blocks
from recruitai.modules.agents.blocks.research import ResearchQueries, ResearchText
from recruitai.modules.agents.helpers.runner import TextResult
from recruitai.modules.coach.reports import Report
from recruitai.modules.cvreview.schemas import (
    BlockComment,
    LlmDimension,
    LlmReview,
    LlmSummary,
    Quote,
)
from recruitai.modules.diary.story import DiaryDraft
from recruitai.modules.jobs.providers import factory
from recruitai.modules.letters.schemas import LetterDraft
from recruitai.modules.matching.schemas import FitCheck
from recruitai.modules.work.loop import Arg, Next, Pick
from recruitai.modules.work.todo import TodoItem
from recruitai.worker import app  # noqa: F401  (the CLI reads ``app``)
from tests.e2e_canned import DIARY_DRAFT, LETTER_DRAFT
from tests.e2e_radar_fakes import Provider

FAIL_FLAG = Path(".e2e-run/fail-ai")


def _text(parts: tuple[Part, ...] | list[Part]) -> str:
    return "".join(p.text for p in parts if isinstance(p, TextPart))


def compared(said: str) -> Next:
    """Two agents each search once and report, then the answer (browser test of a split work)."""

    def call(tool: str, todo: list[TodoItem], **inputs: str) -> Next:
        args = [Arg(name=k, value=v) for k, v in inputs.items()]
        return Next(done=False, tool=tool, inputs=args, todo=todo)

    if '<data name="your part">' in said:
        if "(none yet)" in said:
            return call("web_search", [], query="rent")
        return Next(done=True, answer="A scripted report.")
    if '<data name="todo">' not in said:
        items = [
            TodoItem(text="Rent in Lyon", state="doing"),
            TodoItem(text="Rent in Porto", state="doing"),
            TodoItem(text="Cost of moving"),
        ]
        return call("split_work", items, part_1="Rent in Lyon", part_2="Rent in Porto")
    return Next(
        done=True,
        answer="Lyon is a little cheaper than Porto.",
        todo=[
            TodoItem(n=1, state="done", note="About 900 EUR a month"),
            TodoItem(n=2, state="done", note="About 1,000 EUR a month"),
            TodoItem(n=3, state="skipped", note="No reliable source"),
        ],
    )


def fit_score(parts: tuple[Part, ...] | list[Part]) -> int:
    """By the offer, not by call order: a spec sees the same matches whatever ran before it."""
    text = "".join(p.text for p in parts if isinstance(p, TextPart))
    return 38 if "Java" in text else 74 if "Data Engineer" in text else 86


def cv_review(parts: tuple[Part, ...] | list[Part]) -> LlmReview:
    """A "poor" comment on every non-heading line, quoting its first words (so it is grounded
    and its highlight shows on the PDF)."""
    text = "".join(p.text for p in parts if isinstance(p, TextPart))
    listing = text.split("<cv_blocks>")[1].split("</cv_blocks>")[0]
    blocks = [b for b in json.loads(listing) if b["kind"] != "heading"]
    dim = LlmDimension(
        reason="Scripted.", block_ids=[b["id"] for b in blocks], score=60
    )
    return LlmReview(
        comments=[
            BlockComment(
                block_id=b["id"],
                criterion="impact.metric",
                citations=[Quote(block_id=b["id"], quote=b["text"][:20])],
                why="No number shows the result.",
                improve="Add one measurable result.",
                rewrite=None,
                rating="poor",
            )
            for b in blocks
        ],
        summary=LlmSummary(strengths=[], top_fixes=[b["id"] for b in blocks[:2]]),
        scope=dim,
        stack=dim,
        projects=dim,
        progression=dim,
    )


RESEARCH_PAGE = "https://research.example.test/article"
_fetch_public_page = blocks.fetch_public_page


async def fetch_page(url: str) -> str:
    """The research pages of the scripted search; any other address behaves as usual."""
    if url == RESEARCH_PAGE:
        return "Scripted page: solar capacity grew in 2025."
    return await _fetch_public_page(url)


async def comparison(text: str) -> Next:
    """Two searches at once, then an answer that takes a while the first time."""
    if "Scripted." not in text:
        ask = [Arg(name="query", value=f"option {n}") for n in "AB"]
        return Next(
            done=False,
            tool="web_search",
            inputs=[ask[0]],
            also=[Pick(tool="web_search", inputs=[ask[1]])],
            notes="Settled: option A exists.",
        )
    if "stopped" not in text:
        await asyncio.sleep(8)
    heard = "with Lyon" if "Add Lyon" in text else "without Lyon"
    return Next(done=True, answer=f"Compared {heard} ([source]({RESEARCH_PAGE})).")


class ScriptedFit(FakeLLMGateway):
    async def ground(
        self, *, query: str, system: str, feature: str, continuation: bool = True
    ) -> GroundedAnswer:
        return GroundedAnswer(
            "Scripted.", [Source("Example research", RESEARCH_PAGE)], []
        )

    async def generate(  # type: ignore[override]
        self, *, schema: type, parts: tuple[Part, ...] | list[Part] = (), **_: object
    ) -> Any:
        if (
            FAIL_FLAG.exists()
        ):  # a browser test switches the AI "off" by creating this file
            raise UpstreamUnavailable(
                "The AI provider is unavailable.", code="ai_unavailable"
            )
        if (
            schema is TextResult
        ):  # a helper step in a flow (browser test of the helpers)
            return TextResult(text="A canned helper answer.")
        text = _text(parts)
        if schema is Next and "[compare]" in text:  # long enough to be stopped
            return await comparison(text)
        if schema is Next and "Compare" in text:  # a to-do list
            return compared(text)
        if schema is Next:  # a work session (ask box, Work): one step, then the answer
            return Next(
                done=True,
                answer="Scripted answer: this copy has no real AI, so it only shows how a finished piece of work looks.",
            )
        if schema is ResearchQueries:  # the research report template
            return ResearchQueries(queries=["solar capacity 2025"])
        if schema is ResearchText:
            return ResearchText(report="Solar capacity grew in 2025 [1].")
        if schema is LlmReview:  # the CV review (browser test of the PDF highlight)
            return cv_review(parts)
        if schema is LetterDraft:  # POST /letters runs in the worker
            return LETTER_DRAFT
        if schema is Report:  # what a planned flow found (ADR 0090)
            return Report(text="Best price today: 900 EUR.")
        if schema is DiaryDraft:  # POST /diary runs in the worker
            return DIARY_DRAFT
        score = fit_score(parts)
        weak = score < 70
        return FitCheck.model_validate(
            {
                "is_fit": not weak,
                "fit_score": score,
                "recommendation": "no_go" if weak else "go",
                "strengths": []
                if weak
                else ["Python and FastAPI experience", "PostgreSQL in production"],
                "gaps": ["No cloud certification"],
                "reasons": ["Scripted for the browser test"],
                "key_missing_requirements": ["Kubernetes"] if score != 86 else [],
                "confidence": 0.8,
                "summary": "Scripted.",
                "constructive_feedback": "Mention your FastAPI services.",
            }
        )


_llm = ScriptedFit()
blocks.fetch_public_page = fetch_page
dependencies.build_llm_gateway = lambda *a, **k: _llm  # type: ignore[assignment]
factory.france_travail_provider = lambda: Provider()  # type: ignore[assignment]
