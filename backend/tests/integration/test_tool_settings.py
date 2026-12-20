"""/api/v1/tools/{id}/settings (ADR 0056): validated against the tool's fields, secrets sealed and
never read back, one org never sees another's."""

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core import tools as registry

TOOL = registry.Tool(
    "settings_probe",
    "web",
    (("q", True),),
    ("out",),
    settings=(
        registry.Field("site", "text", "probe.site", required=True),
        registry.Field("limit", "number", "probe.limit", min=1, max=10),
        registry.Field("mode", "choice", "probe.mode", choices=("a", "b")),
        registry.Field("api_key", "secret", "probe.key"),
    ),
)
URL = "/api/v1/tools/settings_probe/settings"
KEY = "sk-synthetic-9f8e7d6c"


@pytest.fixture(autouse=True)
def probe(monkeypatch):
    monkeypatch.setitem(registry._TOOLS, TOOL.id, TOOL)


async def test_get_put_and_secret_masked(
    client: httpx.AsyncClient, db_session: AsyncSession, ada, bob
):
    # flow-control blocks keep their settings on each step, never per org
    assert (
        await client.get("/api/v1/tools/wait/settings", headers=ada)
    ).status_code == 404
    got = (await client.get(URL, headers=ada)).json()
    assert [f["key"] for f in got["fields"]] == ["site", "limit", "mode", "api_key"]
    assert got["values"] == {"api_key": {"set": False}}

    body = {"values": {"site": "example.org", "limit": 3, "api_key": KEY}}
    r = await client.put(URL, headers=ada, json=body)
    assert r.status_code == 200, r.text
    assert KEY not in r.text
    assert r.json()["values"] == {
        "site": "example.org",
        "limit": 3,
        "api_key": {"set": True},
    }
    assert (await client.get(URL, headers=ada)).json() == r.json()
    assert KEY not in (await client.get(URL, headers=ada)).text

    row = (await db_session.execute(text("SELECT ciphertext, name FROM secrets"))).one()
    assert (
        KEY.encode() not in bytes(row.ciphertext)
        and row.name == "settings_probe.api_key"
    )
    stored = (
        await db_session.execute(text("SELECT values::text FROM tool_settings"))
    ).scalar_one()
    assert KEY not in stored

    kept = await client.put(URL, headers=ada, json={"values": {"site": "b.example"}})
    assert kept.json()["values"]["api_key"] == {"set": True}  # left out: unchanged
    cleared = await client.put(
        URL, headers=ada, json={"values": {"site": "b.example", "api_key": ""}}
    )
    assert cleared.json()["values"]["api_key"] == {"set": False}

    # another org: nothing of ada's, and its own write does not touch ada's
    assert (await client.get(URL, headers=bob)).json()["values"] == {
        "api_key": {"set": False}
    }
    await client.put(
        URL, headers=bob, json={"values": {"site": "bob.example", "api_key": "bob"}}
    )
    assert (await client.get(URL, headers=ada)).json()["values"]["site"] == "b.example"

    for values, field in (
        ({"site": ""}, "site"),  # required
        ({"site": "x", "limit": 11}, "limit"),
        ({"site": "x", "mode": "c"}, "mode"),
        ({"site": "x", "nope": 1}, "nope"),
    ):
        bad = await client.put(URL, headers=ada, json={"values": values})
        assert bad.status_code == 422
        assert field in [e["field"] for e in bad.json()["errors"]]
    assert (
        await client.get("/api/v1/tools/nope/settings", headers=ada)
    ).status_code == 404
