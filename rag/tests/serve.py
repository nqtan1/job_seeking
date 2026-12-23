"""The real service on a throwaway database, with the models played locally: what the backend's
tests and browser tests call. ``DATABASE_URL=... python -m tests.serve <port>``"""

import os
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
import uvicorn
from fastapi import FastAPI

import rag.models
from rag.app import create_app
from rag.settings import get_settings
from tests.database import fresh
from tests.fake_vendor import Vendor

if __name__ == "__main__":
    settings = fresh(os.environ["DATABASE_URL"])
    rag.models._google_headers = lambda: {"Authorization": "Bearer google"}
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    real = app.router.lifespan_context
    vendor = Vendor()
    vendor.facts = {
        "Marie Curie directs the Radium Institute": (
            "Marie Curie", "directs", "Radium Institute",
        ),
        "the Radium Institute published about brachytherapy": (
            "Radium Institute", "published", "brachytherapy",
        ),
    }  # fmt: skip

    @asynccontextmanager
    async def played(app: FastAPI) -> AsyncIterator[None]:
        async with (
            real(app),
            httpx.AsyncClient(transport=httpx.MockTransport(vendor)) as http,
        ):
            app.state.models = rag.models.Models(settings, http)
            yield

    app.router.lifespan_context = played
    uvicorn.run(app, port=int(sys.argv[1]), log_level="warning")
