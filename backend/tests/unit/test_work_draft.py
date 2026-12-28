"""The second look at a researched answer: which figures no source holds, and when it is due."""

from types import SimpleNamespace

from recruitai.modules.work import draft

SEEN = [
    "Doanh thu 9 tháng đạt 828,3 tỷ đồng, vốn chủ sở hữu 2.352.900.000.000 đồng.",
    "The share closed at 32,950 on 16 September; EPS was 88. Debt: 1 962 bn. ROE 0.82%.",
    "https://example.test/a/987654321",
]


def test_figures_a_source_holds_in_any_writing_unit_or_rounding_are_known():
    answer = (
        "Giá 32.950 đồng, doanh thu 828,3 tỷ (828 tỷ), vốn chủ gần 2.353 tỷ, nợ vay 1.962 tỷ, "
        "ROE 0,82%, EPS 88 năm 2025, 29 phiên."
    )
    assert draft.unsourced(answer, SEEN) == []


def test_a_figure_from_nowhere_is_listed_once_unless_marked_as_worked_out():
    answer = (
        "Lost 48.45 million shares, 48.45 in all. P/E is about 374 [=]. Cash: 987654321. "
        "See [x](https://example.test/555123)."
    )
    assert draft.unsourced(answer, SEEN) == ["48.45", "987654321"]


def test_only_a_researched_answer_is_looked_at_again_and_once():
    def ran(*tools: str) -> list[SimpleNamespace]:
        return [SimpleNamespace(tool_id=t, state="ok") for t in tools]

    assert not draft.due(ran("web_search", "read_page"))
    assert draft.due(ran("web_search", "read_page", "web_search"))
    assert draft.due(ran("split_work"))
    assert not draft.due(ran("split_work", draft.CHECK))
    failed = [SimpleNamespace(tool_id="web_search", state="failed")] * 4
    assert not draft.due(failed)
