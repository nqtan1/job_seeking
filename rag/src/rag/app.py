"""The API (ADR 0078). Private: called by the app's own services, which say whose library it is."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, Any
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from rag import index
from rag.auth import allowed
from rag.db import create_pool
from rag.index import DocumentState, Pool, Progress
from rag.models import ModelError, Models, OwnModels, Usage
from rag.search import Answer, search
from rag.settings import get_settings

Query = Annotated[str, Field(min_length=1, max_length=2000)]
Text = Annotated[str, Field(max_length=20_000)]


class Page(BaseModel):
    n: int = Field(ge=1)
    text: str


class DocumentIn(BaseModel):
    version: str = Field(min_length=1, max_length=200)
    pages: list[Page]


class With(BaseModel):
    """``models``: the person's own server, for the jobs it names."""

    models: OwnModels | None = None


class SearchIn(With):
    query: Query
    k: int = Field(default=5, ge=1, le=20)
    document_ids: list[UUID] = Field(max_length=10_000)


class EmbedIn(With):
    texts: list[Text] = Field(min_length=1, max_length=index.EMBED_SLICE)
    query: bool = False


class RerankIn(With):
    query: Query
    texts: list[Text] = Field(min_length=1, max_length=200)


class EmbedOut(BaseModel):
    vectors: list[list[float]]
    space: str
    usage: Usage


class Ranked(BaseModel):
    index: int
    score: float


def _pool(request: Request) -> Pool:
    pool: Pool = request.app.state.pool
    return pool


def _models(request: Request) -> Models:
    models: Models = request.app.state.models
    return models


Db = Annotated[Pool, Depends(_pool)]
Ai = Annotated[Models, Depends(_models)]
router = APIRouter(prefix="/v1", dependencies=[Depends(allowed)])
ORG = "/orgs/{org}"
DOC = ORG + "/documents/{doc}"


@router.put(DOC)
async def put_document(
    org: UUID, doc: UUID, body: DocumentIn, pool: Db
) -> dict[str, int]:
    pages = [(p.n, p.text) for p in body.pages]
    return {"passages": await index.put(pool, org, doc, body.version, pages)}


@router.post(DOC + "/advance")
async def advance(org: UUID, doc: UUID, body: With, pool: Db, ai: Ai) -> Progress:
    return await index.advance(pool, ai, org, doc, body.models)


@router.delete(DOC, status_code=204)
async def delete_document(org: UUID, doc: UUID, pool: Db) -> None:
    await index.delete(pool, org, doc)


@router.delete(ORG, status_code=204)
async def delete_org(org: UUID, pool: Db) -> None:
    await index.delete_org(pool, org)


@router.post(ORG + "/status")
async def status(org: UUID, body: With, pool: Db, ai: Ai) -> list[DocumentState]:
    """A POST because "ready" depends on the models, and a person's key is no query string."""
    return await index.states(pool, ai, org, body.models)


@router.get(ORG + "/graph")
async def graph(org: UUID, pool: Db) -> list[dict[str, Any]]:
    return await index.graph(pool, org)


@router.post(ORG + "/search")
async def search_library(org: UUID, body: SearchIn, pool: Db, ai: Ai) -> Answer:
    return await search(
        pool, ai, org, body.query, body.k, body.document_ids, body.models
    )


@router.post("/embed")
async def embed(body: EmbedIn, ai: Ai) -> EmbedOut:
    target = ai.target("embed", body.models)
    assert target is not None  # Settings requires one
    vectors, usage = await ai.embed(target, body.texts, query=body.query)
    return EmbedOut(vectors=vectors, space=target.label, usage=usage)


@router.post("/rerank")
async def rerank(body: RerankIn, ai: Ai) -> list[Ranked]:
    target = ai.target("rerank", body.models)
    if target is None:
        raise ModelError("rerank_off", 422)
    ranked = await ai.rerank(target, body.query, body.texts)
    return [Ranked(index=i, score=s) for i, s in ranked]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    # httpx logs every URL it opens at INFO
    logging.getLogger("httpx").setLevel(logging.WARNING)
    async with create_pool(settings) as pool, httpx.AsyncClient() as http:
        app.state.pool, app.state.models = pool, Models(settings, http)
        yield


def _code(status: int, code: str) -> JSONResponse:
    return JSONResponse({"code": code}, status)


def create_app() -> FastAPI:
    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(router)

    @app.get("/health")
    async def health() -> str:
        return "ok"

    @app.exception_handler(ModelError)
    async def model_error(_: Request, exc: ModelError) -> JSONResponse:
        return _code(exc.status, exc.code)

    @app.exception_handler(index.UnknownDocument)
    async def unknown(_: Request, exc: index.UnknownDocument) -> JSONResponse:
        return _code(404, "unknown_document")

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        return _code(422, "invalid")  # the default answer repeats the text it refused

    return app
