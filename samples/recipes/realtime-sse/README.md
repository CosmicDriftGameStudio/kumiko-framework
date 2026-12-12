# Realtime SSE

Server-sent events — live updates without F5.

## What it shows

- Entity writes that fan out over SSE
- Client subscription shape for live lists
- Menu counters as one request: many small live queries side by side (`useQuery(..., { batch: true })`) travel as one `POST /api/query-batch`; each is authorised on its own and a failing one leaves the others alone. The SSE signal stays the single live connection, a change refetches the batch
- Presence: `createPresenceFeature({ entities: ["message"] })` answers who else has a message open; the heartbeat is a write, the others get an SSE frame addressed to their user id (no names inside)

## Source

Feature entry point: `src/feature.ts`.

## Tests

Needs the Postgres from the repo root's `docker-compose.yml` (`docker compose up -d`); `TEST_DATABASE_URL` defaults to `postgresql://kumiko:kumiko@localhost:15432/kumiko_test`.

```bash
cd samples/recipes/realtime-sse
bun test
```
