"""Answer blocks as plain Markdown, and how hard a message makes the model think (ADR 0086)."""

import json

import pytest

from recruitai.ai.blocks import GUIDE, plain
from recruitai.ai.text import known_links
from recruitai.modules.coach.effort import effort_of


def _block(kind: str, body: object) -> str:
    return f"```{kind}\n{body if isinstance(body, str) else json.dumps(body)}\n```"


def test_a_file_gets_the_blocks_as_ordinary_markdown():
    chart = {
        "type": "bar", "title": "Rent", "unit": "€", "labels": ["Lyon", "Paris"],
        "series": [{"name": "2026", "values": [780, 1240]}],
    }  # fmt: skip
    offer = {"title": "K2", "shop": "Shop", "price": "65 EUR", "url": "https://a.example/k2"}  # fmt: skip
    text = "\n\n".join(
        [_block("verdict", "Choose Go."), "It is 460 € less [=] or so [?].", _block("chart", chart), _block("offers", [offer])]
    )  # fmt: skip
    out = plain(text)
    assert "```" not in out and "[=]" not in out and "[?]" not in out
    assert "**Choose Go.**" in out and "It is 460 € less or so." in out
    assert "| Lyon | 780 € |" in out and "| Paris | 1240 € |" in out
    assert "- [K2](https://a.example/k2), Shop: 65 EUR" in out
    # a broken block stays readable, ordinary code is not touched
    assert plain(_block("chart", "{oops")) == "{oops"
    assert plain(_block("python", "print(1)")) == _block("python", "print(1)")


def test_the_guides_own_examples_are_valid_blocks():
    assert "```" not in plain(GUIDE)
    assert "| Paris | 1240 € |" in plain(GUIDE)


@pytest.mark.parametrize(
    ("message", "effort"),
    [
        ("Thanks!", "low"), ("Merci beaucoup", "low"), ("Cảm ơn bạn", "low"), ("ok", "low"),
        ("Thanks, but is it legal?", None), ("What is a CDI?", None), ("okra recipes", None),
        ("Compare Go and Rust for a beginner", "high"), ("So sánh hai hợp đồng này", "high"),
        ("x" * 600, "high"), ("Who? When? Where?", "high"),
    ],
)  # fmt: skip
def test_effort_moves_only_for_clear_cases(message: str, effort: str | None):
    assert effort_of(message, files=False) == effort
    assert effort_of("Thanks!", files=True) == "high"


def test_an_offer_keeps_only_an_address_a_tool_gave():
    real, made_up = "https://shop.example/k2", "https://shop.example/k9"
    answer = _block("offers", [{"title": "K2", "url": real}, {"title": "K9", "url": made_up}])  # fmt: skip
    kept = json.loads(known_links(answer, f"found: {real}").split("\n")[1])
    assert [o["url"] for o in kept] == [real, ""]
