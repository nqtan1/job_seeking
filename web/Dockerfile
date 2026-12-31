# The web app for a self-hosted server (deploy/): built by pnpm, served by Caddy, which also does TLS and
# forwards /api. Needs BuildKit: `--build-context deploy=../deploy` brings the Caddyfile (compose does it).
# VITE_* are baked into the files at build time: a change needs a rebuild.
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /w
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_APP_ID
ARG VITE_APPCHECK_SITE_KEY
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_RELEASE
ARG VITE_POSTHOG_KEY
ARG VITE_LEGAL_PUBLISHER
ARG VITE_LEGAL_CONTACT
ARG VITE_LEGAL_ADDRESS
ARG VITE_LEGAL_AI
ARG VITE_LEGAL_HOST
RUN pnpm build

FROM caddy:2.10-alpine
# non-root: the caddy binary already carries the right to bind 80 and 443
RUN addgroup -S app && adduser -S -G app app && chown -R app:app /data /config
COPY --from=deploy Caddyfile /etc/caddy/Caddyfile
COPY --from=build /w/dist /srv
USER app
