# Tenant Isolation

Multi-tenant data isolation by default.

## What it shows

- Tenant filter on ordinary handlers
- `ctx.db.upsert`: insert-or-update on a tenant-scoped, non-event-sourced table. `conflictTarget` must contain `tenantId` and match a declared unique index (here `tenant_id, key`); event-fed tables are rejected
- `tenantRef` on a projection: a global read table with a column that points at another tenant; destroying that tenant deletes the rows, other tenants' rows stay (`src/__tests__/tenant-ref.integration.test.ts`)
- What breaks if you forget tenancy (and how the framework prevents it)

## Source

Feature entry point: `src/feature.ts`.

## Tests

Needs the Postgres from the repo root's `docker-compose.yml` (`docker compose up -d`); `TEST_DATABASE_URL` defaults to `postgresql://kumiko:kumiko@localhost:15432/kumiko_test`.

```bash
cd samples/recipes/tenant-isolation
bun test
```
