# Self-hosting on one Linux server

## What you need
- x86_64 or arm64 Linux, 4 GB RAM, 20 GB disk, Docker Engine with the Compose and Buildx plugins.
- A domain whose DNS points to the server, ports 80 and 443 open.
- A Firebase project: Authentication turned on, your domain in its authorised domains, a web app (API key,
  app id), App Check with a reCAPTCHA Enterprise key for your domain, a service account key (JSON).
- A key for one AI vendor.

## First start
```bash
cd deploy
cp .env.example .env && chmod 600 .env    # fill it in
mkdir -p secrets && chmod 700 secrets     # put firebase-service-account.json in it
chmod 644 secrets/firebase-service-account.json   # the containers' user must read it
docker compose up -d --build              # the first build takes several minutes
docker compose ps                         # api, worker, web, postgres healthy; migrate exited 0
```
If the very first start failed, the database may be half set up: `docker compose down -v` and start again.
`down -v` deletes all data, so never use it on a server that holds some.

## Update
Take a backup, then `git pull && docker compose up -d --build`. `migrate` runs before the new api and worker.
A changed `VITE_*` value needs the rebuild too. Changed only `.env`: `docker compose up -d`.

## Back up
```bash
mkdir -p backups && chmod 700 backups
docker compose exec -T postgres pg_dump -U postgres -Fc recruitai > backups/db.dump
docker compose run --rm --no-deps -T api tar -C /data -cf - . > backups/files.tar
```
With the rag profile also dump `recruitai_rag`. With S3, back up the bucket with your provider's tools.
Keep `SECRETS_KEY` (and `.env`) somewhere else than the dumps: without the key people must connect their
accounts again, and with both a thief can read them. Copy the backups off the server.

## Restore (also: move to another machine)
On the new server: install Docker, clone the repository, copy `.env` and `secrets/`, then:
```bash
docker compose build
docker compose up -d --wait postgres      # an empty volume: the roles are created
docker compose exec -T postgres pg_restore -U postgres -d recruitai --clean --if-exists --exit-on-error < backups/db.dump
docker compose run --rm --no-deps -T api tar -C /data -xf - < backups/files.tar
docker compose up -d
```
Then point the DNS to the new server. Restore into an empty volume only.

## Change the AI vendor
In `.env` set `AI_PROVIDER` and that vendor's key, then `docker compose up -d`.
- `gemini`: `GEMINI_API_KEY` and `GEMINI_PAID_KEY=true` (billed project), or Vertex.
- `anthropic`: `ANTHROPIC_API_KEY`. Claude has no voice and no embeddings: add an OpenAI or Gemini key for
  the library's search; without one voice is off.
- `openai`: `OPENAI_API_KEY`.
- `qwen`: `QWEN_BASE_URL` (https) and `QWEN_MODEL_NAME`. No voice, no embeddings and no web search: as for Claude, a second key does
  the first two.

Then try each model once (a few real, paid calls): `docker compose exec api python -m recruitai.smoke`.
Update `VITE_LEGAL_AI` and `VITE_LEGAL_HOST` and rebuild, so the privacy page stays true. It says that the data
never trains an AI and is stored as you name it: check your vendor's terms before you go live.
The library is searched with the model that indexed it: when embeddings move to another vendor, run
`docker compose exec api python -m recruitai.reindex` once, or people's papers are not found.

## Library GraphRAG (optional)
Set `SERVICE_TOKEN` and `RAG_URL=http://rag:8000` (and `RAG_SEARCH=true` once indexed), then `docker compose --profile rag up -d --build`.
It uses OpenAI-compatible models (`RAG_*` in `.env`) and answers only callers that send the token.

## Behind another proxy or load balancer
Set `DOMAIN=http://:80` and let the outer proxy do TLS. It must not buffer `/api` (server-sent events).

## On a managed container host
Use a managed Postgres 16 with pgvector: create the two roles and the extension as `postgres-init.sh` does.
Run these images, one per service (env: the same names and values as `compose.yaml`):

| Service | Image | Command | Env |
|---|---|---|---|
| migrate, once per release | `backend/Dockerfile.api` | `sh -c "alembic upgrade head && python -m recruitai.core.db_grants"` | only the `migrate` block |
| api, port 8000, health `/health` | `backend/Dockerfile.api` | image default | `x-app-env` |
| worker, always on, no port | `backend/Dockerfile.worker` | image default | `x-app-env` |
| web, ports 80 and 443 | `web/Dockerfile` | image default | `DOMAIN`, `API_UPSTREAM=host:port` of the api |

Build the web image with `docker build --build-context deploy=../deploy` from `web/`, the `VITE_*` values as
`--build-arg`. Use `STORAGE_BACKEND=s3` unless the host gives api and worker one shared, lasting volume.
Put the service account JSON where `GOOGLE_APPLICATION_CREDENTIALS` points, as a secret file.

## Look around
`docker compose logs -f api worker web` (logs hold ids, never content; 5 files of 10 MB per service).
