import os
from collections.abc import AsyncIterator, Callable
from typing import Any

os.environ.setdefault("ENV", "local")
os.environ.setdefault(
    "DATABASE_URL",
    os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql://postgres:postgres@localhost:5432/recruitai_rag_test",
    ),
)

import httpx
import pytest

from rag.app import create_app
from rag.db import create_pool
from rag.models import Models
from rag.settings import Settings
from tests.database import fresh
from tests.fake_vendor import Vendor


@pytest.fixture(scope="session")
def settings() -> Settings:
    return fresh(os.environ["DATABASE_URL"])


@pytest.fixture
def vendor(monkeypatch: pytest.MonkeyPatch) -> Vendor:
    monkeypatch.setattr(
        "rag.models._google_headers", lambda: {"Authorization": "Bearer google"}
    )
    monkeypatch.setattr("rag.models._PAUSES", (0.0, 0.0))
    return Vendor()


@pytest.fixture
async def api(settings: Settings, vendor: Vendor) -> AsyncIterator[httpx.AsyncClient]:
    """The real app on the real database; only the models' servers are played by ``vendor``."""
    app = create_app()
    transport = httpx.MockTransport(vendor)
    async with (
        create_pool(settings) as pool,
        httpx.AsyncClient(transport=transport) as http,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="http://rag"
        ) as client,
    ):
        app.state.pool, app.state.models = pool, Models(settings, http)
        yield client


@pytest.fixture
def index(api: httpx.AsyncClient) -> Callable[..., Any]:
    async def run(org: object, doc: object, *pages: str, own: Any = None) -> list[Any]:
        """Send a paper and advance until the graph has read it; every step's answer."""
        url = f"/v1/orgs/{org}/documents/{doc}"
        body = {
            "version": "v1",
            "pages": [{"n": n, "text": t} for n, t in enumerate(pages, 1)],
        }
        assert (await api.put(url, json=body)).status_code == 200
        steps = []
        while not steps or not steps[-1]["done"]:
            r = await api.post(f"{url}/advance", json={"models": own})
            assert r.status_code == 200, r.text
            steps.append(r.json())
            assert len(steps) < 20
        return steps

    return run
