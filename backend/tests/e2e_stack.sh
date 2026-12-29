#!/usr/bin/env bash
# An isolated stack for browser tests, beside the everyday dev servers: its own database
# (recruitai_e2e), API on :8011, scripted worker, and the shared Firebase emulator.
# Two stacks side by side (parallel worktrees): E2E_DB=recruitai_e2e_x E2E_API_PORT=8021 tests/e2e_stack.sh up
#
#   tests/e2e_stack.sh up      # create the database, start the API and the worker
#   (cd ../web && E2E_WEB_PORT=5174 E2E_API_URL=http://localhost:8011 pnpm exec playwright test radar)
#   tests/e2e_stack.sh down    # stop everything and drop the database
set -euo pipefail
cd "$(dirname "$0")/.."
RUN=.e2e-run
DB=${E2E_DB:-recruitai_e2e}
PORT=${E2E_API_PORT:-8011}
export ENV=local DATABASE_URL="postgresql+psycopg://postgres:postgres@localhost:5432/$DB" \
  FIREBASE_AUTH_EMULATOR_HOST=localhost:9099 FIREBASE_PROJECT_ID=demo-recruitai \
  APP_CHECK_ENFORCED=false STORAGE_BACKEND=local LOCAL_STORAGE_ROOT=./.data-e2e \
  EMAIL_BACKEND=fake ENV_FILE= E2E_APP_ROLE=1

case "${1:-}" in
up)
  mkdir -p "$RUN"
  docker compose exec -T postgres psql -U postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
  # The API and the worker sign in as this role (tests/app_role.py), as deployed: it owns nothing, so row-level
  # security applies to it. Rights come before the tables: the migrations below then hand each one over.
  docker compose exec -T postgres psql -U postgres -q -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
DO $$ BEGIN CREATE ROLE recruitai_test_app; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE recruitai_test_app NOSUPERUSER LOGIN PASSWORD 'recruitai_test_app';
GRANT USAGE ON SCHEMA public TO recruitai_test_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO recruitai_test_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO recruitai_test_app;
SQL
  uv run alembic upgrade head > "$RUN/migrate.log" 2>&1
  uv run python -m recruitai.core.queue_schema >> "$RUN/migrate.log" 2>&1
  nohup uv run uvicorn tests.e2e_server:app --port $PORT > "$RUN/api.log" 2>&1 &
  echo $! > "$RUN/api.pid"
  PYTHONPATH=. nohup uv run procrastinate --app=tests.e2e_worker.app worker > "$RUN/worker.log" 2>&1 &
  echo $! > "$RUN/worker.pid"
  for _ in $(seq 1 30); do curl -sf localhost:$PORT/health >/dev/null && break; sleep 1; done
  curl -sf localhost:$PORT/health && echo " api up (:$PORT), worker started"
  ;;
down)
  for p in api worker; do
    [ -f "$RUN/$p.pid" ] && pkill -P "$(cat "$RUN/$p.pid")" 2>/dev/null; [ -f "$RUN/$p.pid" ] && kill "$(cat "$RUN/$p.pid")" 2>/dev/null || true
  done
  sleep 1
  docker compose exec -T postgres psql -U postgres -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)"
  rm -rf "$RUN" .data-e2e
  echo "stack stopped, database dropped"
  ;;
*) echo "usage: $0 up|down"; exit 1 ;;
esac
