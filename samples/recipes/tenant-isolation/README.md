# Multi tenant data isolation example

Multi-tenant data isolation by default.

## What it shows

- Tenant filter on ordinary handlers
- `ctx.db.upsert`: insert-or-update on a tenant-scoped, non-event-sourced table. `conflictTarget` must contain `tenantId` and match a declared unique index (here `tenant_id, key`); event-fed tables are rejected
- Rows about a destroyed tenant leave a read table through an event (apply on `tenant.updated` with `status: "destroyed"`), so a rebuild keeps them gone (`src/__tests__/tenant-ref.integration.test.ts`)
- `tenantRef` on an entity: rows kept under an operator tenant about another tenant (a dealer's name, mail) are forgotten when that tenant is destroyed, and the record key of their personal fields is erased so the event history is unreadable too
- What breaks if you forget tenancy (and how the framework prevents it)

## Source

Feature entry point: `src/feature.ts`.

## Tests

Needs the Postgres from the repo root's `docker-compose.yml` (`docker compose up -d`); `TEST_DATABASE_URL` defaults to `postgresql://kumiko:kumiko@localhost:15432/kumiko_test`.

```bash
cd samples/recipes/tenant-isolation
bun test
```
