# HTTP route dispatch

An `r.httpRoute` that calls write handlers in-process, for example a token endpoint of an app's
own OAuth server.

## What it shows

- `deps.dispatch.write(qualifiedName, payload, { as: "system", tenantId })` runs a handler
  through the normal pipeline, without an HTTP loop
- `systemDispatch: { reason, allow }` is the explicit opt-in: a route without it has no system
  caller, and a route with it reaches only the handlers named in `allow`
- Handlers marked `dispatchOnly` stay closed to `/api/write`

## Source

Feature entry point: `src/feature.ts`.

## Tests

Needs the Postgres from the repo root's `docker-compose.yml` (`docker compose up -d`); `TEST_DATABASE_URL` defaults to `postgresql://kumiko:kumiko@localhost:15432/kumiko_test`.

```bash
cd samples/recipes/http-route-dispatch
bun test
```
