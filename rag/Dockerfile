# The library's GraphRAG service (ADR 0078). Same shape as backend/Dockerfile.api: the dependency
# layer changes only with uv.lock, non-root at runtime.
FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim AS builder
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project

FROM python:3.13-slim-bookworm
RUN groupadd --system app && useradd --system --gid app --create-home app
WORKDIR /app
COPY --from=builder --chown=app:app /app/.venv /app/.venv
COPY --chown=app:app src /app/src
ENV PYTHONPATH=/app/src PATH="/app/.venv/bin:${PATH}"
RUN python -m compileall -q /app/src
USER app
EXPOSE 8000
# `python -m rag.db` in this image applies the migrations (a one-off job on deploy)
CMD ["uvicorn", "--factory", "rag.app:create_app", "--host", "0.0.0.0", "--port", "8000"]
