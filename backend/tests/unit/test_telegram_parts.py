"""Telegram as a chat surface (ADR 0090), the pure parts: what Telegram sends, what we send back."""

import json
from uuid import uuid4

from recruitai.core.telegram import MAX_MESSAGE, Update, _update
from recruitai.modules.coach import telegram_parts as parts
from recruitai.modules.coach.schemas import ProposalMeta


def test_only_private_chats_are_read_and_a_press_names_its_message() -> None:
    private = {"id": 7, "type": "private"}
    message = {"message_id": 3, "chat": private}
    press = {"id": "cb", "data": "a:x:y", "message": message}
    assert _update({"update_id": 1, "message": message | {"text": "hi"}}) == Update(1, 7, "hi")  # fmt: skip
    assert _update({"update_id": 2, "message": message | {"photo": []}}) == Update(2, 7, "")  # fmt: skip
    assert _update({"update_id": 3, "callback_query": press}) == Update(3, 7, "a:x:y", "button", 3, "cb")  # fmt: skip
    group = message | {"chat": {"id": -1, "type": "group"}, "text": "hi"}
    assert _update({"update_id": 4, "message": group}) == Update(4, 0, "", "other")
    assert _update({"update_id": 5, "edited_message": message}).kind == "other"


def test_an_answer_is_plain_text_in_at_most_three_messages() -> None:
    said = "## Plan\n\n**Do** `this`: [docs](/library?doc=1) [1] [?]\n\n```verdict\nGo.\n```"
    assert parts.plain(said, "https://app.test") == (
        "Plan\n\nDo this: docs (https://app.test/library?doc=1) [1]\n\nGo."
    )
    paragraph = "word " * 600  # 3000 characters
    two = parts.split(f"{paragraph}\n\n{paragraph}", "more")
    assert two == [paragraph.strip(), paragraph.strip()]
    many = parts.split("\n\n".join([paragraph] * 5), "more: URL")
    assert len(many) == 3 and many[-1].endswith("\n\nmore: URL")
    one_word = parts.split("x" * (MAX_MESSAGE * 4), "more")
    assert len(one_word) == 3 and all(len(p) <= MAX_MESSAGE for p in one_word)


def test_a_plan_card_reads_in_plain_words_and_some_cards_stay_on_the_web() -> None:
    args = {
        "goal": "Watch prices", "steps": json.dumps([{"title": "Search", "who": "Scout", "with": "bikes in Lyon"}]),
        "inputs": json.dumps({"max_price": "900"}),
        "cadence": "weekly", "at_time": "08:00", "weekday": "0", "ai_per_day": "4",
        "graph": "SECRET-GRAPH", "flow_id": str(uuid4()),
    }  # fmt: skip
    plan = ProposalMeta(action_id=uuid4(), tool="make_plan", summary="Set up: prices", args=args, untrusted=True)  # fmt: skip
    text, buttons = parts.card(plan, "en", "https://app.test/chat/1")
    for line in ("Goal: Watch prices", "1. Search (Scout)", "bikes in Lyon", "max price: 900", "Every Monday at 08:00", "about 4", "Warning", "To change it"):  # fmt: skip
        assert line in text
    assert "SECRET-GRAPH" not in text and args["flow_id"] not in text
    assert buttons is not None
    [(start, yes), (_, no)] = buttons[0]
    assert start == "Start" and yes == f"a:{plan.action_id.hex}:y" and no.endswith(":n")
    assert max(len(d.encode()) for _, d in buttons[0]) <= 64

    delete = ProposalMeta(action_id=uuid4(), tool="calendar_delete_event", summary="Delete it", args={"event_id": "e"}, untrusted=False)  # fmt: skip
    text, buttons = parts.card(delete, "fr", "https://app.test/chat/1")
    assert buttons is None and "https://app.test/chat/1" in text

    job = {"goal": "Jobs", "kind": "job_search", "query": "data Lyon", "min_fit": "70", "steps": "[]"}  # fmt: skip
    text, buttons = parts.card(
        plan.model_copy(update={"args": job}), "en", "https://app.test"
    )
    assert buttons and "Search: data Lyon" in text and "From 70/100" in text
    # one message cannot show it whole: it is confirmed in the app
    long = args | {
        "steps": json.dumps([{"title": "S", "who": "w", "with": "x" * 600}] * 8)
    }
    text, buttons = parts.card(
        plan.model_copy(update={"args": long}), "en", "https://app.test"
    )
    assert (
        buttons is None
        and text.endswith("https://app.test")
        and len(text) <= MAX_MESSAGE
    )
