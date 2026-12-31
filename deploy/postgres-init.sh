#!/bin/bash
# Runs once, when the database volume is empty. Two plain roles: the migrator owns the schema, the app
# role (api, worker, rag) only reads and writes rows, so row-level security applies to it.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v migrator="$DB_MIGRATOR_PASSWORD" -v app="$DB_APP_PASSWORD" <<'SQL'
CREATE ROLE recruitai_migrator LOGIN PASSWORD :'migrator';
CREATE ROLE recruitai_app LOGIN PASSWORD :'app';
ALTER DATABASE recruitai OWNER TO recruitai_migrator;
-- only a superuser may create it; the migrations' IF NOT EXISTS then skips
CREATE EXTENSION IF NOT EXISTS vector;
CREATE DATABASE recruitai_rag OWNER recruitai_migrator;
\connect recruitai_rag
CREATE EXTENSION IF NOT EXISTS vector;
SQL
