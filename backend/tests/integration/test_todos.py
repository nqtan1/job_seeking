"""The checklist on Today: /api/v1/todos (ADR 0075)."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.modules.todos.service import MAX_OPEN

URL = "/api/v1/todos"


@pytest.fixture(autouse=True)
async def _as_the_app_role(db_session: AsyncSession):
    """As deployed: the tests' superuser skips row-level security, so a query that forgets its org
    would pass here and fail on the server."""
    for sql in (
        "CREATE ROLE rls_todos_test NOSUPERUSER",
        "GRANT USAGE ON SCHEMA public TO rls_todos_test",
        "GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_todos_test",
        "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO rls_todos_test",
        "SET LOCAL ROLE rls_todos_test",
    ):
        await db_session.execute(text(sql))


@pytest.fixture
def ada(emulator_token):
    return {"Authorization": f"Bearer {emulator_token('uid-todo-a', 'a@todo.test')}"}


@pytest.fixture
def bob(emulator_token):
    return {"Authorization": f"Bearer {emulator_token('uid-todo-b', 'b@todo.test')}"}


async def test_a_line_is_added_once_ticked_unticked_and_removed(
    client: httpx.AsyncClient, ada, db_session: AsyncSession
):
    taken = {"title": " Reply to Acme ", "link": "/tracker", "source": "followup:a1"}
    first = await client.post(URL, json=taken, headers=ada)
    assert first.status_code == 201 and first.json()["title"] == "Reply to Acme"
    again = await client.post(URL, json=taken, headers=ada)
    assert again.json()["id"] == first.json()["id"]
    for _ in range(2):  # typed lines may repeat
        await client.post(URL, json={"title": "Buy stamps"}, headers=ada)
    rows = (await client.get(URL, headers=ada)).json()
    assert [r["title"] for r in rows] == ["Reply to Acme", "Buy stamps", "Buy stamps"]

    one = f"{URL}/{rows[0]['id']}"
    assert (
        await client.patch(one, json={"done": True}, headers=ada)
    ).status_code == 204
    assert (await client.get(URL, headers=ada)).json()[0]["done_at"]
    # done: the same follow-up may come back another day
    later = await client.post(URL, json=taken, headers=ada)
    assert later.json()["id"] != first.json()["id"]
    await client.patch(one, json={"done": False}, headers=ada)
    assert (await client.get(URL, headers=ada)).json()[0]["done_at"] is None

    old = datetime.now(UTC) - timedelta(days=2)
    await db_session.execute(
        text("UPDATE todos SET done_at = :at WHERE id = :id"),
        {"at": old, "id": rows[0]["id"]},
    )
    await db_session.commit()
    left = (await client.get(URL, headers=ada)).json()
    assert rows[0]["id"] not in [r["id"] for r in left] and len(left) == 3
    assert (
        await client.delete(f"{URL}/{rows[1]['id']}", headers=ada)
    ).status_code == 204
    assert len((await client.get(URL, headers=ada)).json()) == 2


async def test_another_person_sees_and_changes_nothing(
    client: httpx.AsyncClient, ada, bob
):
    row = (await client.post(URL, json={"title": "Mine"}, headers=ada)).json()
    assert (await client.get(URL, headers=bob)).json() == []
    one = f"{URL}/{row['id']}"
    assert (
        await client.patch(one, json={"done": True}, headers=bob)
    ).status_code == 404
    assert (await client.delete(one, headers=bob)).status_code == 404
    assert (await client.get(URL, headers=ada)).json() == [row]


async def test_only_paths_of_the_app_are_kept_as_links_and_the_list_has_an_end(
    client: httpx.AsyncClient, ada, db_session: AsyncSession
):
    async def add(**body: str) -> int:
        body = {"title": "x", **body}
        return (await client.post(URL, json=body, headers=ada)).status_code

    for link in ("//evil.test", "/\\evil.test", "https://evil.test", "javascript:x"):
        assert await add(link=link) == 422
    for title in ("  ", "a\x00b", "x" * 201):
        assert await add(title=title) == 422
    assert await add(link="/") == 201
    assert await add(title="x" * 200, link="/work/1?session=2&step=3") == 201

    for _ in range(MAX_OPEN - 2):
        assert await add() == 201
    full = await client.post(URL, json={"title": "one more"}, headers=ada)
    assert full.status_code == 422 and full.json()["code"] == "todos_limit"
    first = (await client.get(URL, headers=ada)).json()[0]
    await client.patch(f"{URL}/{first['id']}", json={"done": True}, headers=ada)
    assert await add() == 201  # a ticked line frees its place
