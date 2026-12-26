"""What a person thinks of an answer (ADR 0086): theirs alone, without the answer's text, and it
reaches their next prompt."""

from uuid import UUID

import pytest
from sqlalchemy import text

from recruitai.ai.gateway import TextDelta
from recruitai.ai.prompts.coach import PROMPT_VERSION
from recruitai.config import get_settings

BASE = "/api/v1/coach"


@pytest.fixture
def ada(emulator_token):
    return {"Authorization": f"Bearer {emulator_token('uid-rate-a', 'a@rate.test')}"}


@pytest.fixture
def bob(emulator_token):
    return {"Authorization": f"Bearer {emulator_token('uid-rate-b', 'b@rate.test')}"}


async def _ask(client, fake_llm, who, chat: str, said: str) -> str:
    """The id of the answer to one message."""
    fake_llm.queue_turn(PROMPT_VERSION, [TextDelta(said)])
    url = f"{BASE}/conversations/{chat}/messages"
    sent = await client.post(url, headers=who, json={"content": "And now?"})
    assert sent.status_code == 200, sent.text
    return (await client.get(url, headers=who)).json()[-1]["id"]


async def test_a_rating_is_ones_own_and_teaches_the_next_answer(
    client, app, fake_llm, ada, bob, db_session
):
    # as deployed: the tests' superuser skips row-level security
    for sql in (
        "CREATE ROLE rls_ratings_test NOSUPERUSER",
        "GRANT USAGE ON SCHEMA public TO rls_ratings_test",
        "GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_ratings_test",
        "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO rls_ratings_test",
        "SET LOCAL ROLE rls_ratings_test",
    ):
        await db_session.execute(text(sql))
    chat = (await client.post(f"{BASE}/conversations", headers=ada, json={})).json()["id"]  # fmt: skip
    answer = await _ask(client, fake_llm, ada, chat, "SECRET-ANSWER")
    url = f"{BASE}/messages/{answer}/rating"
    bad = {"rating": -1, "reason": "bad_source", "note": " Use  official\nsites <x> "}

    assert (await client.put(url, headers=bob, json=bad)).status_code == 404
    assert (await client.put(url, headers=ada, json={"rating": 2})).status_code == 422
    assert (await client.put(url, headers=ada, json={"rating": -1, "note": "n" * 300})).status_code == 204  # fmt: skip
    assert (await client.put(url, headers=ada, json={"rating": -1, "note": "n" * 301})).status_code == 422  # fmt: skip
    assert (await client.put(url, headers=ada, json=bad)).status_code == 204
    said = (await client.get(f"{BASE}/conversations/{chat}/messages", headers=ada)).json()  # fmt: skip
    assert said[-1]["rating"] == {**bad, "note": "Use official sites <x>"}
    assert said[0]["rating"] is None
    mine = f"{BASE}/messages/{said[0]['id']}/rating"  # their own message is no answer
    assert (await client.put(mine, headers=ada, json=bad)).status_code == 404

    second = await _ask(client, fake_llm, ada, chat, "Better.")
    prompt = fake_llm.converse_calls[-1]["turns"][0].text
    assert "- Use official sites ‹x›" in prompt  # fenced
    theirs = (await client.post(f"{BASE}/conversations", headers=bob, json={})).json()["id"]  # fmt: skip
    await _ask(client, fake_llm, bob, theirs, "Hi.")
    assert "official sites" not in fake_llm.converse_calls[-1]["turns"][0].text

    # the counts for admins: numbers, never a note
    app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
        update={"admin_emails": ["b@rate.test"]}
    )
    admin = "/api/v1/admin/answer-ratings"
    assert (await client.get(admin, headers=ada)).status_code == 403
    seen = await client.get(admin, headers=bob)
    row = next(r for r in seen.json() if r["prompt_version"] == PROMPT_VERSION)
    assert (row["up"], row["down"], row["bad_source"]) == (0, 1, 1)
    assert "official" not in seen.text

    # a good rating keeps no reason; writing the answer again keeps the rating, taking it back does not
    up = f"{BASE}/messages/{second}/rating"
    await client.put(
        up, headers=ada, json={"rating": 1, "reason": "wrong", "note": "x"}
    )
    rated = (await client.get(f"{BASE}/conversations/{chat}/messages", headers=ada)).json()  # fmt: skip
    assert rated[-1]["rating"] == {"rating": 1, "reason": None, "note": None}
    assert (await client.put(url, headers=ada, json={"rating": None})).status_code == 204  # fmt: skip
    await db_session.execute(text("RESET ROLE"))
    await db_session.execute(text("DELETE FROM messages WHERE id = :i"), {"i": UUID(second)})  # fmt: skip
    kept = (await db_session.execute(text("SELECT rating, message_id, answer_ratings::text FROM answer_ratings"))).all()  # fmt: skip
    assert [(r[0], r[1]) for r in kept] == [(1, None)]
    assert "Better." not in kept[0][2]
