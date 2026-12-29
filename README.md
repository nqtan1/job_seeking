# RecruitAI

An AI companion for your job search. Upload your CV once, then let RecruitAI find and score jobs for you, write tailored cover letters, track your applications and coach you through interviews. Your data stays in the EU and is never used to train AI.

## What it does

- **Profile**: your CV is turned into a structured profile (no photo, date of birth or nationality kept).
- **Jobs and radar**: search France Travail, or let the daily radar shortlist matching offers; you approve or dismiss each one.
- **Fit analysis**: strengths, gaps and what is missing for a given job.
- **Letters**: a tailored cover letter you edit block by block, rendered to PDF.
- **Tracker**: applications from saved to offer, with interview reminders.
- **Assistant**: a chat grounded in your profile, the job and the fit analysis. It can also plan work, run your automations and report back, in the app or on Telegram. When a request is too big for one reply, it offers to hand it to a Work. Anything that changes your data waits for your tap.
- **Work**: hand over a bigger request. The agent works step by step; when the request has several parts it writes a to-do list, shows it as it moves on, and does not finish while a part is still open. Independent parts go to up to three agents that work at the same time, each with its own context; they only read, and the agent you talk to writes the answer. Give it a link and it reads the page, a PDF, and the pages of the same site that matter. A researched answer gets a second look before you see it: figures no source holds are sent back, and what you took for granted is checked. A finished work can repeat: **Repeat this** turns it into an automation you confirm in the chat. Every file you add or make (CV, letters, chat files, exports) opens only for your signed-in account: no link works in another browser.
- **Voice**: dictate a message, listen to an answer, or talk with the Assistant hands free (see below).
- **Sensitive data**: bank cards, bank accounts, identity numbers, passwords and access keys are hidden before any AI model reads a text.
- **Privacy**: export all your data as a ZIP, or delete your account and everything with it, any time.

## Talk with the Assistant

1. Open **Chat** and leave the message box empty: the Send button becomes **Talk**. Tap it once and allow the microphone.
2. Speak, then pause for a second. What you said is written down, answered and read aloud, then it listens again.
3. Speak or tap to interrupt an answer. **End** stops the talk; so do leaving the chat and a minute of silence.

- Speak English, French or Vietnamese, and change when you like: the answer follows the language of what you just said.
- In a very loud place the end of a sentence can be missed: tap **Send now**, or use a headset.
- A card (a calendar event, for example) is confirmed by a tap, never by a spoken yes.
- Sound goes to Google (Vertex AI, in the EU) and is not kept. Each person has a daily limit: about 30 minutes of long dictations and 15 minutes of answers read aloud.

It needs a verified e-mail address and HTTPS (or `localhost`). Settings, in `backend/config.yaml` and `backend/config.prod.yaml` (the deployed one): `voice_enabled` turns it on, `voice_listen`, `voice_speak` and `talk` under `agents` name the models. The daily limits are `voice_daily_listen_tokens` and `voice_daily_speak_tokens`.

## Layout

| Path | What |
|---|---|
| `backend/` | FastAPI API + Procrastinate worker (`src/recruitai/`), Alembic migrations |
| `web/` | React + TypeScript + Vite app |
| `infra/` | Terraform and `deploy.sh` for Google Cloud (Cloud Run, Cloud SQL, Hosting) |
| `.github/workflows/` | CI (checks, tests, images) and CD |

## Run it locally

```bash
cd backend
cp .env.example .env            # ENV=local is required; the app fails fast without it
docker compose up -d            # Postgres 16 + Firebase Auth emulator
uv sync
uv run alembic upgrade head
uv run python -m recruitai.core.queue_schema                    # queue tables (again after a Procrastinate update)
uv run fastapi dev src/recruitai/main.py                       # API
uv run procrastinate --app=recruitai.worker.app worker          # worker (letters, exports, radar)

cd ../web && pnpm install && pnpm dev                           # web app
```

Checks before a change is done:

```bash
cd backend && uv run ruff check . && uv run ruff format --check . && uv run mypy src && uv run lint-imports && uv run pytest
cd web && pnpm lint && pnpm typecheck && pnpm test --run && pnpm build
```

Design docs live in `docs/` (gitignored, local only). See `backend/README.md` for backend setup details and `infra/README.md` for deployment.
