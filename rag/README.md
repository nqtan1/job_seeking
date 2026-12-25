# recruitai-rag

GraphRAG over a person's library (ADR 0078): a private service with its own image and database. The app sends
pages and asks questions; it never sees passages' vectors, the graph, or which models do the work.

| Call (under `/v1`) | What it does |
|---|---|
| `PUT /orgs/{org}/documents/{id}` | keep a document's passages (`version`, `pages`); no model call |
| `POST .../documents/{id}/advance` | one slice of work: vectors first (`ready`), then the graph (`done`); says what it cost |
| `POST /orgs/{org}/status` | every document held: version, ready, done |
| `POST /orgs/{org}/search` | `query`, `k`, `document_ids` -> passages with their page, facts, papers missing |
| `GET /orgs/{org}/graph` | what the graph says (data export) |
| `DELETE /orgs/{org}`, `.../documents/{id}` | forget |
| `POST /embed`, `POST /rerank` | the models alone |

Errors are `{"code": ...}`. Callers: `AUDIENCE` + `CALLERS` (Google ID tokens); no check with `ENV=local`.

## Models
`EMBED_MODEL`, `RERANK_MODEL` ("" = off), `EXTRACT_MODEL`, each `google:<model>` (Vertex, the default) or `openai:<model>` at
`OPENAI_BASE_URL` (+ `OPENAI_API_KEY`). A changed embedding model re-embeds each document at its next `advance`; vectors of two models are never compared.
All local, nothing leaves the machine:
```bash
EMBED_MODEL=openai:bge-m3 EXTRACT_MODEL=openai:qwen3 RERANK_MODEL= OPENAI_BASE_URL=http://localhost:11434/v1   # Ollama
```
`models` in a call names a person's own server for some of the jobs; only origins in `MODEL_ORIGINS` are accepted.
A rerank server must answer `POST {base}/rerank` with `results[].index` and `relevance_score` (vLLM, Jina, Cohere's shape).

## Develop
```bash
docker compose -f ../backend/docker-compose.yaml up -d postgres
docker compose -f ../backend/docker-compose.yaml exec postgres createdb -U postgres recruitai_rag   # once
export ENV=local DATABASE_URL=postgresql://postgres:postgres@localhost:5432/recruitai_rag GOOGLE_CLOUD_PROJECT=...
uv sync && uv run python -m rag.db && uv run uvicorn --factory rag.app:create_app --port 8020
# in the backend: RAG_URL=http://localhost:8020 RAG_SEARCH=true
uv run ruff check . && uv run ruff format --check . && uv run mypy --strict src && uv run pytest
```
Or in Docker: `docker compose --profile rag up -d --build` in `backend/`.
Schema: numbered files in `src/rag/sql/`, applied by `python -m rag.db`; a shipped file is never edited.
