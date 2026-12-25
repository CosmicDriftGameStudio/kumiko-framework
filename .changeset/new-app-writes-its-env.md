---
"@cosmicdrift/kumiko-dev-server": patch
"create-kumiko-app": patch
---

A new app gets a `.env` with fresh `JWT_SECRET` and `KUMIKO_SECRETS_MASTER_KEY_V1`, so it starts without editing a file. The generated `docker-compose.yml` waits for Postgres with `docker compose up -d --wait`.

<!-- kumiko-changes
feature: create-kumiko-app
type: improvement
title: A new app starts without editing a file
detail: `bun create kumiko-app` writes a `.env` next to `.env.example`, readable only by its owner, with freshly generated `JWT_SECRET` and `KUMIKO_SECRETS_MASTER_KEY_V1`. The generated `docker-compose.yml` has a Postgres healthcheck, so `docker compose up -d --wait` returns once the database accepts connections.
-->
