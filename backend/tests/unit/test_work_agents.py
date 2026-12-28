from recruitai.modules.work import agents


def test_each_agent_gets_an_equal_share_and_the_session_keeps_enough_to_answer():
    assert agents.share(44, 3) == agents.LONGEST
    assert agents.share(20, 3) == 5
    assert agents.share(11, 2) == 4
    assert agents.share(10, 2) == 0  # 3 each: too few to do anything


def test_tasks_are_read_once_each():
    given = {"part_1": "A", "part_2": " A ", "part_3": "B", "other": "C"}
    assert agents.tasks(given) == ["A", "B"]


def test_a_report_is_cut_between_words_and_keeps_only_the_sources_it_cites():
    long = "https://search.example.test/" + "r" * 300
    other = "https://search.example.test/" + "s" * 300
    sources = f"One: {long}\nTwo: {other}"
    out = agents.reports(
        [
            ("Rent in Lyon", f"900 EUR ({long}) " + "word " * 2_000, sources),
            ("B", None, ""),
        ]
    )
    assert out["part_1"].startswith(f"Rent in Lyon\n900 EUR ({long}) word")
    assert (
        out["part_1"].endswith("word …")
        and len(out["part_1"]) < agents.REPORT_CHARS + 400
    )
    assert out["part_2"] == "B\nNot finished: nothing came back."
    assert out["sources"] == f"One: {long}"
