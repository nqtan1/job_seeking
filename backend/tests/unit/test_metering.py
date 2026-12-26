"""The provider-neutral token meter (ADR 0068): pure arithmetic."""

from recruitai.ai.gateway import FilePart, TextPart, UserTurn
from recruitai.ai.metering import FILE_TOKENS, Meter, estimate_prompt, units
from recruitai.config import TokenWeights


def test_units_are_tokens_by_default_and_weighted_per_model():
    assert units({}, "any-model", input=100, output=10, cached=40) == 110
    weights = {
        "default": TokenWeights(output=2),
        "big": TokenWeights(input=2, output=10, cached_input=0.5),
    }
    assert units(weights, "local", input=100, output=10) == 120
    assert units(weights, "big", input=100, output=10, cached=40) == 240


def test_the_provider_count_wins_and_silence_is_estimated():
    told = Meter(prompt_estimate=999)
    told.count(input=10, output=5, cached=50)  # never more cached than input
    assert told.settle(ok=True) is False
    assert (told.input_tokens, told.output_tokens, told.cached_tokens) == (10, 5, 10)

    silent = Meter(prompt_estimate=30)  # a local server that counts nothing
    silent.received("x" * 40)
    assert silent.settle(ok=True) is True
    assert (silent.input_tokens, silent.output_tokens) == (30, 10)

    cut = Meter(prompt_estimate=30)  # the person closed the stream mid-reply
    cut.received("é" * 20)
    assert cut.settle(ok=False) is True
    assert (cut.input_tokens, cut.output_tokens) == (30, 10)

    refused = Meter(prompt_estimate=30)  # failed before any reply: free
    assert refused.settle(ok=False) is False
    stopped = Meter(prompt_estimate=40)  # by the person, before the first word
    assert stopped.settle(ok=False, left=True) is True
    assert (stopped.input_tokens, stopped.output_tokens) == (40, 0)
    assert (refused.input_tokens, refused.output_tokens) == (0, 0)


def test_files_in_a_turn_are_estimated_by_page():
    turn = UserTurn("abcd", (TextPart("abcd"), FilePart(b"", "application/pdf", 3)))
    assert estimate_prompt("", [turn]) == 2 + 3 * FILE_TOKENS
