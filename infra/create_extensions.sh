#!/usr/bin/env bash
# One-time per env (ADR 0058): create the Postgres extensions the migrations use. Cloud SQL lets only an admin
# (cloudsqlsuperuser) do it and the IAM migrate role is not one, so `alembic upgrade head` stops with
# "permission denied to create extension" until this ran once. After it, the migration's own
# `CREATE EXTENSION IF NOT EXISTS` just skips. Same throwaway-job pattern as reassign_owner.sh (the admin URL secret,
# the VPC). Run it for dev, then for prod, before the first deploy that carries the migration.
# Also prepares the GraphRAG service's database once Terraform has made it (rag.tf, ADR 0078).
# Usage: ./create_extensions.sh [project]      (the image is the one the migrate job runs now, never :latest)
set -euo pipefail
P=${1:-dev-recruitai}; R=europe-west9
EXT="vector"   # keep in step with every CREATE EXTENSION in backend/alembic/versions (tests/unit/test_extensions_parity.py)
IMG=${IMG:-$(gcloud run jobs describe recruitai-migrate --project "$P" --region $R \
  --format='value(spec.template.spec.template.spec.containers[0].image)')}
PY=$(cat <<'PYEOF' | base64 -w0
import os, psycopg
u = os.environ["DATABASE_URL"].replace("postgresql+psycopg://", "postgresql://", 1)
for db in ({}, {"dbname": "recruitai_rag"}):
    try:
        c = psycopg.connect(u, autocommit=True, **db)
    except psycopg.OperationalError as e:
        if not db:
            raise
        print("recruitai_rag: skipped, cannot connect (not created yet?)", e.sqlstate)
        continue
    for name in os.environ["EXT"].split():
        c.execute(f'CREATE EXTENSION IF NOT EXISTS "{name}"')
    if db:  # a new database: only its owner may create tables until this
        c.execute(f'GRANT CREATE, USAGE ON SCHEMA public TO "recruitai-migrate@{os.environ["P"]}.iam"')
    print("extensions:", c.execute("select current_database(), extname, extversion from pg_extension order by 2").fetchall())
PYEOF
)
trap 'gcloud run jobs delete recruitai-ext-once --project "$P" --region $R --quiet 2>/dev/null || true' EXIT
gcloud run jobs deploy recruitai-ext-once --project "$P" --region $R --image "$IMG" \
  --service-account "recruitai-api@$P.iam.gserviceaccount.com" \
  --network recruitai --subnet recruitai-run --vpc-egress private-ranges-only \
  --set-secrets DATABASE_URL=recruitai-database-url:latest --set-env-vars "EXT=$EXT,P=$P" \
  --command sh --args="-c,echo $PY | base64 -d | python -" --max-retries 0
gcloud run jobs execute recruitai-ext-once --project "$P" --region $R --wait
