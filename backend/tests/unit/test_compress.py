"""Condensing a long text (ai/compress.py): nothing happens within the budget, a long text is
condensed by the model and keeps its facts, and an outage cuts the middle with a mark, never blind."""

from typing import Any

from recruitai.ai.compress import Condensed, cut, fit
from recruitai.ai.gateway import FakeLLMGateway
from recruitai.ai.prompts.condense import FEATURE
from recruitai.core.errors import AppError


class Down:
    """A gateway that is out of quota."""

    async def generate(self, **_: Any) -> Any:
        raise AppError(code="quota_exceeded")


async def test_fit_leaves_a_short_text_alone_condenses_a_long_one_and_cuts_the_middle_on_failure():
    llm = FakeLLMGateway()
    assert await fit(llm, "short", budget=100, purpose="x") == "short"
    assert llm.calls == []  # no model call, nothing lost

    long = "Revenue was 4.2M EUR in 2025 (https://a.example/r). " + "filler " * 2000
    llm.queue(
        FEATURE, Condensed(text="Revenue 4.2M EUR in 2025 (https://a.example/r).")
    )
    got = await fit(llm, long, budget=1_000, purpose="a source")
    assert (
        got == "Revenue 4.2M EUR in 2025 (https://a.example/r)." and len(llm.calls) == 1
    )
    assert "filler" in llm.calls[0].parts[0].text  # the text reached the model whole

    out = await fit(Down(), long, budget=1_000, purpose="a source")
    assert (
        len(out) <= 1_000 and out.startswith("Revenue was 4.2M") and "left out" in out
    )
    assert cut("abcdef", 100) == "abcdef"
