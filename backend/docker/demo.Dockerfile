# The "demo copy" (local Docker only): the real API and worker code with the SCRIPTED server of the e2e tests
# (canned model answers, fake job provider, no email sent), so a person or a tester model can use the whole app
# at no cost and nothing leaves the machine. Not for deployment: it ships tests/ and a dev dependency set.
FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PATH="/app/.venv/bin:${PATH}" PYTHONPATH=/app/src:/app
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-install-project
COPY src ./src
COPY alembic ./alembic
COPY alembic.ini config.yaml ./
COPY tests ./tests
EXPOSE 8000
CMD ["uvicorn", "tests.e2e_server:app", "--host", "0.0.0.0", "--port", "8000"]
