import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai import packs  # noqa: F401  registers every tool (ADR 0039)
from recruitai.config import Settings
from recruitai.core.auth import warm_certs
from recruitai.core.db import close_db, get_db, init_db, warm_up
from recruitai.core.error_handlers import install_error_handlers
from recruitai.core.logging import configure_logging
from recruitai.core.middleware import RequestContextMiddleware
from recruitai.core.observability import init_sentry
from recruitai.core.storage_routes import router as local_storage_router
from recruitai.core.tasks_routes import router as tasks_router
from recruitai.modules.agents.connections.router import router as connections_router
from recruitai.modules.agents.contacts.router import (
    public_router as email_public_router,
)
from recruitai.modules.agents.contacts.router import router as contacts_router
from recruitai.modules.agents.flows.router import router as flows_router
from recruitai.modules.agents.helpers.router import router as helpers_router
from recruitai.modules.applications.router import router as applications_router
from recruitai.modules.calendar.router import router as calendar_router
from recruitai.modules.candidates.router import router as candidates_router
from recruitai.modules.coach.files_router import router as chat_files_router
from recruitai.modules.coach.router import router as coach_router
from recruitai.modules.cvreview.router import router as cvreview_router
from recruitai.modules.demo.router import router as demo_router
from recruitai.modules.demo.router import status_router as demo_status_router
from recruitai.modules.diary.router import router as diary_router
from recruitai.modules.documents.library_router import router as library_router
from recruitai.modules.documents.router import router as documents_router
from recruitai.modules.documents.router import signature_router
from recruitai.modules.identity.router import admin_router
from recruitai.modules.identity.router import router as identity_router
from recruitai.modules.jobs.router import router as jobs_router
from recruitai.modules.letters.router import router as letters_router
from recruitai.modules.matching.router import router as matching_router
from recruitai.modules.notes.router import router as notes_router
from recruitai.modules.privacy.router import admin_router as privacy_admin_router
from recruitai.modules.privacy.router import router as privacy_router
from recruitai.modules.radar.public_router import router as radar_public_router
from recruitai.modules.radar.router import router as radar_router
from recruitai.modules.results.router import router as results_router
from recruitai.modules.today.router import router as today_router
from recruitai.modules.todos.router import router as todos_router
from recruitai.modules.voice.router import router as voice_router
from recruitai.modules.work.files_router import router as work_files_router
from recruitai.modules.work.router import router as work_router


def create_app() -> FastAPI:
    settings = Settings()  # type: ignore[call-arg]  # fields are populated from the environment, not passed here
    configure_logging(settings.log_level)
    init_sentry(settings, "api")

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        init_db(settings)
        # Pay the first DB connection (TLS, IAM token) and the Firebase certificate download at
        # startup, in parallel, instead of inside the first user's request. Best effort.
        warming = asyncio.gather(
            warm_up(), warm_certs(settings), return_exceptions=True
        )
        try:
            yield
        finally:
            warming.cancel()
            await close_db()

    # A deployed run.app URL is public: only a local API serves the schema and docs (gen:api, CI).
    hidden = settings.env != "local"
    app = FastAPI(
        title="RecruitAI",
        lifespan=lifespan,
        openapi_url=None if hidden else "/openapi.json",
        docs_url=None if hidden else "/docs",
        redoc_url=None if hidden else "/redoc",
    )
    install_error_handlers(app)
    # JSON lists compress ~5-10x; Starlette skips text/event-stream, so the coach SSE stays live.
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(RequestContextMiddleware)
    app.include_router(identity_router)
    app.include_router(admin_router)
    app.include_router(documents_router)
    app.include_router(library_router)
    app.include_router(signature_router)
    app.include_router(candidates_router)
    app.include_router(jobs_router)
    app.include_router(matching_router)
    app.include_router(letters_router)
    app.include_router(cvreview_router)
    app.include_router(notes_router)
    app.include_router(results_router)
    app.include_router(today_router)
    app.include_router(calendar_router)
    app.include_router(coach_router)
    app.include_router(chat_files_router)
    app.include_router(work_files_router)
    app.include_router(applications_router)
    app.include_router(privacy_router)
    app.include_router(privacy_admin_router)
    app.include_router(helpers_router)
    app.include_router(todos_router)
    app.include_router(diary_router)
    app.include_router(voice_router)
    app.include_router(work_router)
    app.include_router(demo_router)
    app.include_router(demo_status_router)
    app.include_router(flows_router)
    app.include_router(contacts_router)
    app.include_router(connections_router)
    app.include_router(email_public_router)
    app.include_router(radar_router)
    app.include_router(radar_public_router)
    app.include_router(tasks_router)

    if (
        settings.storage_backend == "local"
    ):  # only ENV=local may use it (Settings validator)
        app.include_router(local_storage_router)

    @app.get("/health")
    def health() -> dict[str, str]:
        """Liveness only: never touches the database."""
        return {"status": "ok"}

    @app.get("/api/ping", status_code=204)
    def ping() -> Response:
        """Public and free: the web app calls it as soon as it loads, so a scaled-to-zero
        instance is already starting while the user signs in (Hosting only forwards /api/**)."""
        return Response(status_code=204)

    @app.get("/ready", response_model=None)
    async def ready(
        db: Annotated[AsyncSession, Depends(get_db)],
    ) -> dict[str, str] | JSONResponse:
        """Readiness: the database answers. No exception text in the response."""
        try:
            await db.execute(text("SELECT 1"))
        except (SQLAlchemyError, OSError):
            return JSONResponse({"status": "unavailable"}, status_code=503)
        return {"status": "ready"}

    return app


app = create_app()
