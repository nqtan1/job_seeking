# infra/

One Terraform root, one state prefix per env. `dev` = project `dev-recruitai`. Prod is applied only after the same change is verified in dev.

## One-time bootstrap per project (owner, before the first `init`)
```bash
P=dev-recruitai
gcloud services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com --project $P
gcloud storage buckets create gs://$P-tfstate --project $P --location europe-west9 \
  --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update gs://$P-tfstate --versioning
```

## Use
```bash
cd infra
cp envs/dev.tfvars.example envs/dev.tfvars   # edit if needed; *.tfvars is gitignored
terraform init -backend-config=envs/dev.backend.hcl
terraform plan  -var-file=envs/dev.tfvars
terraform apply -var-file=envs/dev.tfvars    # dev only; prod = envs/prod.* once that project exists
```

## Sign-in settings and the browser key (`identity.tf`, ADR 0050)
Both objects exist already (Firebase made them): `import {}` blocks adopt them, so a plan must show
`import` + in-place `update`, never create/destroy. First time per env:
1. `gcloud services enable apikeys.googleapis.com --project <project>` (the key import reads it).
2. Set `browser_api_key_id` in `envs/<env>.tfvars` (`gcloud services api-keys list`), `auth_allow_localhost = true` on dev only.
3. `./deploy.sh plan <env>`, check the two imports, then apply (dev with the owner's OK; prod by hand).
The password policy and enumeration protection are a PATCH by `terraform_data.auth_policies` (the provider
has no field), run on apply with your `gcloud` login. Plan output shows the auth hash config: don't paste it publicly.
TOTP (`totp_mfa`) needs the Identity Platform upgrade first; then set the API's `TOTP_ENABLED=true` (Settings shows
"Two-step sign-in"), and only once every admin has enrolled, `ADMIN_MFA_REQUIRED=true`. Lost phone (no backup codes):
after checking it is the owner, clear the account's factors (the Python Admin SDK cannot; try it once on dev first):
`curl -X POST -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "X-Goog-User-Project: <project>"
-H "Content-Type: application/json" -d '{"localId":"<firebase uid>","mfa":{"enrollments":[]}}'
https://identitytoolkit.googleapis.com/v1/projects/<project>/accounts:update`. They sign in again and re-enrol.
CD runs `backend/scripts/auth_sweep.py` against the
dev API after each deploy: every non-public route must refuse a caller without a token, `/openapi.json` 404. It is a smoke
test (it accepts 403/404/405/422 too: App Check or body validation can answer first); the real
guard is `backend/tests/unit/test_openapi_contract.py`. If the site gets a custom domain, add it to
`hosting_domains` in `identity.tf`, or the plan drops it from sign-in.

## Secrets (values are never in Terraform)
`gcloud secrets versions add recruitai-<name> --data-file=- --project <project>`

A new secret needs its value before Cloud Run can start a revision that reads it. Order, per env:
`./deploy.sh plan <env>`, apply only the container (`-target='google_secret_manager_secret.app["recruitai-<name>"]'`),
add the value, then the full apply. Radar link key: `openssl rand -base64 32 | gcloud secrets versions add
recruitai-radar-link-secret --data-file=- --project <project>` (rotating it voids links already sent).

## The library's GraphRAG service (`rag.tf`, ADR 0078)
Everything is off until `deploy_rag = true`. First time per env, in this order:
1. `./deploy.sh plan <env>` then apply: makes the account, the database `recruitai_rag`, its login and turns the Ranking API on.
2. `./create_extensions.sh <project>`: the vector extension there, and the migrate account's right to make tables.
3. `./deploy.sh build <env>`: pushes the `rag` image.
4. `deploy_rag = true`, plan, apply: the service, its migrate job, and `RAG_URL` on api, tools and worker.
5. `gcloud run jobs execute recruitai-rag-migrate --region europe-west9 --project <project> --wait`: its tables. CD and `deploy.sh deploy` do it from then on.
Libraries now build their index there; agents keep the old search. Compare (`backend/scripts/knowledge_eval.py`), then `rag_search = true`.
Back: `rag_search = false`. `deploy_rag = false` also stops the indexing (the database stays).
`rag_model_servers` lets people use their own model there: their papers are sent to it, so list only servers you accept.

### Connections (Google Calendar, Telegram)
The Tools screen shows "Server settings missing" until these four secrets have a value (then redeploy the API and worker):
| Secret | Where the value comes from |
|---|---|
| `recruitai-google-oauth-client-id`, `recruitai-google-oauth-client-secret` | Google Cloud console, APIs & Services, Credentials, "OAuth client ID" (type Web). Authorised redirect URI: `<APP_BASE_URL>/connections/google`. Enable the Google Calendar API; scope `calendar.events`. Then publish the app (below). |
| `recruitai-telegram-bot-token`, `recruitai-telegram-bot-username` | Telegram, chat with @BotFather, `/newbot`: the token, and the bot name without `@`. |
All four need a value before the apply (a revision that reads a secret without a version fails to start). A placeholder is not "off": the connect button would then fail at Google or Telegram.

**Publish the OAuth app**: Google Auth Platform, Audience, publishing status "In production". While an External app is in "Testing", Google ends
every person's calendar link 7 days after they made it, and nothing on our side can renew it. Publish first, then have people connect again: a
link made in "Testing" keeps its 7 days. Until Google has verified the app, people see a warning screen, and at most 100 can connect. The worker
logs `google_connection_lost` with `age_days`: always 7 = the app is still in "Testing".

People's tokens are sealed with a Cloud KMS key (`recruitai/user-secrets`, `run.tf`; `SECRETS_BACKEND=kms` on api, worker, tools; the migrate job gets none).
One time per env: the plan enables `cloudkms.googleapis.com` and creates the key ring and key, so `./deploy.sh plan dev`, then apply (owner), dev then prod.
Key rings and keys cannot be deleted in GCP (`prevent_destroy` guards the key); rotation is every 90 days, old versions stay for decrypting.
Without the apply, the new API/worker revision cannot start (`SECRETS_KMS_KEY` unset): apply first, then deploy images.

## After a deploy
CD asks `/ready` (the database answers), then runs the `recruitai-smoke` job: a job taken by the live worker, one tiny call to each text
model, one tool call, one embedding (`backend/src/recruitai/smoke.py`). First time per env: `./deploy.sh plan <env>`, apply; until then CD
warns and skips it. A red smoke test does not undo the deploy: read the job's log, then fix or run Rollback. It fails while the worker is
parked (`deploy.sh down`).

## The queue's tables
Procrastinate has its own tables, outside Alembic. The migrate job upgrades them (`core/queue_schema.py`). To raise the cap on
`procrastinate` in `backend/pyproject.toml`: one minor version per deploy; its clean-up files run at the deploy after, so a rollback still works.

## Restore the database (practise it once on dev)
Backups are daily, kept 7, with point-in-time recovery over 7 days. Restore into a **new** instance, never over the live one:
1. `gcloud sql instances clone recruitai recruitai-restore --point-in-time '2026-01-31T09:00:00Z' --project <project>`
2. Look at it (`gcloud sql connect` needs a public IP; from a Cloud Run job otherwise): last rows, number of users.
3. To switch: point the host in the secret `recruitai-database-url` at the clone's private IP, redeploy api, tools, worker and the migrate job.
   The library service takes its host from Terraform (`rag.tf`), not from that secret.
4. Bring the clone into Terraform (`terraform import`) or copy the data back, then delete what is not used: two instances cost double.
People who deleted their account after that moment come back with the restore: delete them again.
The files bucket has **no** second copy (deletion must be immediate): a file deleted by mistake is gone.

## Working hours of the worker (`schedule.tf`)
`worker_hours` in `envs/<env>.tfvars` starts the worker in the morning and stops it in the evening (null = always on).
Outside them nothing in the background runs: PDFs, exports, Telegram and automations wait for the morning. The API and the
database stay on. `./deploy.sh up` works at any hour (the next stop still applies); `./deploy.sh down` also pauses the hours.
Keep 09:00-19:00 UTC inside them: the daily tasks (radar, digest, retention) run then, and a tick over 10 minutes late is lost.
Deploy the backend before the first apply, or the old night-time tasks would be skipped.
A deploy at night ends red on the smoke job (the worker is off): deploy in the hours, or `./deploy.sh up` first. Jobs asked for
at night can also raise the "wait more than 15 min" alert at the morning start.

## Rollback
`rollback.yml` (workflow_dispatch). On prod, start it from a `v*` tag ("Use workflow from" = the tag): the prod
deploy identity only accepts tag refs (`cd.tf`), so a run from `main` fails to authenticate. Prod keeps the 10
newest images (`main.tf`), so the target must be among the last 10 deploys.

## Capacity and abuse (ADR-less notes)

- Traffic reaches Cloud Run through Firebase Hosting rewrites, not a load balancer, so Cloud Armor cannot be attached
  without changing that architecture. The protections are: App Check, per-user and global limits in the app,
  `api_max_instances` (cost ceiling under a flood) and Hosting's own edge.
- Connection budget: `api_max_instances x 20` (api and tools, 10 each) `+ 15` (worker: 10, its queue 4, its listener 1) `+ 8` (rag, 2 x 4)
  must stay under `max_connections - 5` (3 kept for superusers, 2 used by Cloud SQL). Over it, requests fail with a 500.
  Dev: 2 x 20 + 23 = 63 under `sql_max_connections = 70` on `db-f1-micro`, which had 75% of its memory free (2026-12-27).
  Count again before raising `api_max_instances` or the worker's `--concurrency`; the next step up is a bigger `sql_tier`.
- Suggested prod values (plan only, by hand): `api_min_instances = 1`, `sql_tier` one step above `db-f1-micro`.

## Traps and scans
- **Scan alert** (`recruitai_probe`): more than 10 requests a minute on the API for `.env`, `.git`, dumps or WordPress paths.
  Nothing is blocked: many people share one IP, and a hostile page can make a visitor's browser request `/.env`.
- **Decoy secret**: set `canary_secret_id` in the untracked `envs/<env>.tfvars` (never in git, this repo is public), apply, then
  give it a fake value by hand: `openssl rand -base64 24 | gcloud secrets versions add <id> --data-file=- --project <project>`.
  Any read, refused ones included, e-mails `alert_email`. Test it once: `gcloud secrets versions access latest --secret <id>`.
  It catches a stolen account that goes through the project's secrets, not a break-in that stays inside the app.
