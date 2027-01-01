---
status: reference
verified: 2026-11-17
evidence: "packages/framework/src/db/cross-tenant-reads.ts, packages/types/src/handlers.ts, packages/server-runtime/src/security-headers.ts, csp-hashes.ts, rate-limit-defaults.ts; packages/server-runtime/src/__tests__/security-headers.test.ts, csp-hashes.test.ts, run-prod-app.integration.test.ts; packages/framework/src/db/tenant-db-runner-binding.ts, packages/framework/src/db/render-rls-ddl.ts, row-level-security-connection.ts, row-level-security-boot-check.ts; packages/framework/src/db/__tests__/row-level-security-scope.integration.test.ts, row-level-security-boot-check.integration.test.ts"
---

# Security defaults: CSP, rate limits and row level security

Your app is protected without any setting: Content-Security-Policy, rate limits and row level security in Postgres are on.

| Protection | Default | Turn off with |
| --- | --- | --- |
| Content-Security-Policy | only your own scripts | `securityHeaders.csp: false` |
| Rate limits | 600 per minute per IP, 30 for `/api/auth/*` | `rateLimit: false` |
| Row level security | on | `rowLevelSecurity: "off"`, then run `kumiko-schema generate` and apply the migration |

**In production set `trustedProxyHops`** (`0` without a proxy), or the app does not boot. Behind a proxy without it, all visitors share one limit. A value higher than the real number lets a client pick its own limit.

## Allow an external service

In `bin/main.ts`:

```ts illustration {5,6}
await runProdApp({
  securityHeaders: {
    csp: {
      extend: {
        "connect-src": ["https://api.stripe.com"],
        "frame-src": ["https://js.stripe.com"],
      },
    },
  },
});
```

## Limit one handler

Add `rateLimit: { per, limit, windowSeconds }` to the handler.

## Row level security

Postgres blocks other tenants' rows even if a query forgets its filter. A query without a tenant scope returns nothing and does not fail. To show that your app keeps customers apart, see [Prove tenant isolation](/en/guides/prove-tenant-isolation/).

```ts illustration {2,3}
// createTenantDb comes from @cosmicdrift/kumiko-framework/db; scope tenant A
const tenantDb = createTenantDb({ db, tenantId });
const openInvoices = await tenantDb.selectMany(invoiceTable, { status: "open" });
```

The database role must have neither SUPERUSER nor BYPASSRLS.

## Event store

The database refuses to update or delete stored events by accident. Rolling back to a framework version without this needs the triggers removed first, see Details.

## Details

<a id="content-security-policy"></a>

<details>
<summary>Content-Security-Policy: default value, script hashes and options</summary>

An app that passes neither `securityHeaders` nor `rateLimit` to `runProdApp` still ships with a Content-Security-Policy and with the L1/L2 rate limits. Opting out is explicit. Row level security is a second tenant-isolation layer in Postgres and is on by default; `rowLevelSecurity: "off"` turns it off explicitly and logs a boot warning.

Default value, with the inline-script hashes of the build appended to `script-src`:

```
default-src 'self'; script-src 'self' 'sha256-…'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
```

`kumiko build` hashes every inline `<script>` (no `src`, executable type) of every HTML file in `dist/` and writes the result to `dist/csp-hashes.json`. `runProdApp` reads that file from `staticDir` at boot. Hashes come only from the build output, never from request data. If the file is missing or malformed, the CSP carries no hashes, inline scripts are blocked and boot logs a warning.

| `securityHeaders.csp` | Effect |
|---|---|
| omitted | default CSP with build hashes |
| `false` | no CSP header |
| `"…"` | this string replaces the default (no hashes added) |
| `{ extend: { "connect-src": ["https://api.stripe.com"] } }` | adds sources to default directives or adds new directives |

`extend` values must be single tokens without whitespace, `;` or `,`; boot fails otherwise. `'none'` (only `frame-ancestors`) is replaced when extended.

A `hostDispatch` result with `csp` (kinds `html` and `not-found`) wins over the default for that response. It replaces the whole policy, so include your own hashes.

Check it on a running app: `curl -sI https://host/ | grep -i content-security-policy` shows the header with the `sha256-` entries. In the browser, the console reports `Refused to execute inline script` for a script whose hash is missing; the message includes the hash to compare with `dist/csp-hashes.json`.

A `hostDispatch` CSP that drops `'self'` from `default-src` must allow `worker-src 'self'` and `manifest-src 'self'` again when the app uses the `pwa` option. The default needs nothing extra: the manifest and `/sw.js` are same-origin and the worker is registered from the client bundle, not an inline script ([PWA shell recipe](../../samples/recipes/pwa-shell/)).

</details>

<a id="rate-limits"></a>

<a id="client-ip-behind-a-proxy"></a>

<details>
<summary>Rate limits: layers, proxy hops and handler limits</summary>

| Layer | Default | Scope |
|---|---|---|
| L1 `global` | 600 requests / 60 s | every `/api/*` request per client IP |
| L2 `auth` | 30 requests / 60 s | `/api/auth/*` per client IP |

`rateLimit: false` disables both. `rateLimit: { global: { limit: 100 } }` changes only that field; the window and the other layer keep their defaults. `global: false` or `auth: false` disables a single layer. The limiter is a token bucket in Redis, so a burst may exceed the limit by what refilled during the burst.

A handler adds its own L3 limit with `rateLimit: { per, limit, windowSeconds }`. A list such as `rateLimit: [{ per: "user", ... }, { per: "tenant+handler", ... }]` enforces several buckets together: every bucket must have a token, and a rejected request charges none of them. See [`samples/recipes/rate-limiting`](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/rate-limiting).

The limits are keyed on the client IP. Behind an ingress or load balancer set `trustedProxyHops` (or `KUMIKO_TRUSTED_PROXY_HOPS`) to the number of trusted hops. Without it every request carries the proxy's address, all clients share one bucket and the default limits throttle the whole site at once. In production `runProdApp` refuses to boot when neither is set; pass `0` when the app is exposed directly. Set it to the real hop count only: a higher value lets a client choose its own bucket through `X-Forwarded-For`.

</details>

<a id="scope-per-transaction"></a>

<details>
<summary>Row level security: config value and scope per transaction</summary>

The tenant filter of TenantDb is the first isolation layer. Row level security in Postgres is the second: it also stops a forgotten filter, and raw SQL that does not touch the scope settings, from reading or writing another tenant's rows. Deliberate raw SQL can still set `kumiko.scope` itself, so RLS is not a sandbox for hostile SQL. One value in `kumiko.config.ts` sets it for every tool and runner:

| `rowLevelSecurity` | Effect |
|---|---|
| `"on"` (default) | every table with `tenant_id` gets ENABLE and FORCE ROW LEVEL SECURITY and the policy `kumiko_tenant_isolation`, and tables marked `systemRowsReadable` also `kumiko_system_tenant_read`; every transaction sets `kumiko.tenant_id` or `kumiko.scope = 'system'` |
| `"off"` | no policies; boot fails while a table still has row level security enabled, and runProdApp and runWorkerApp log a warning |

`setupTestStack` and the dev server connect as the role `kumiko_app` (NOSUPERUSER NOBYPASSRLS), which owns the database. `"off"` in their options restores the superuser setup without policies.

The policies compare `tenant_id` with the transaction-local setting `kumiko.tenant_id`, or let everything through when `kumiko.scope` is `'system'`. The framework keeps the active scope in the async context of the call and opens each pooled statement as a short transaction that sets the scope first:

```mermaid
sequenceDiagram
  participant H as Handler (tenant A)
  participant F as Framework pool
  participant P as Postgres
  H->>F: ctx.db.selectMany(invoices)
  F->>P: BEGIN
  F->>P: set_config('kumiko.tenant_id', 'A', true)
  F->>P: SELECT ... FROM invoices WHERE tenant_id = 'A'
  P-->>F: rows where policy matches tenant A
  F->>P: COMMIT (setting is gone)
  Note over F,P: no scope: the statement runs unscoped and sees 0 tenant rows
```

The setting is transaction-local, so a pooled connection never carries tenant A into the next request. A savepoint that rolls back also rolls back the settings made inside it.

</details>

<a id="what-a-statement-sees"></a>

<a id="who-sets-the-scope"></a>

<details>
<summary>What a statement sees and who sets the scope</summary>

- A statement without a scope sees no tenant rows. Nothing fails; the result is empty.
- An insert or update for another tenant fails with SQLSTATE 42501 (`new row violates row-level security policy`).
- Rows of the system tenant are readable from a tenant scope only on tables marked `systemRowsReadable` (implicit for `r.referenceData` entities; bundled: config values, template resources, custom-field definitions, pages). Every other table, credentials and PII included, hides them. Code that has to read system rows of such a table uses `systemTenantReadDb(db)`, a read-only TenantDb pinned to the system tenant: RLS then passes exactly the system rows, never another tenant's.
- A system scope sees and writes every row.

Requests, TenantDb, jobs, the event dispatcher, migrations, seeds and projection rebuilds set the scope themselves. App code that reads tenant tables outside these paths goes through one of them: a TenantDb, a job, a system-scoped handler or a granted `unsafeRaw`. A projection write keeps the tenant scope of the command, so a row for another tenant needs `ctx.systemDb` in an `r.systemScope()` feature.

A raw statement on the pool handle has no scope. In a script or a tool, wrap the connection in a TenantDb for the tenant you mean:

```ts illustration
const { db } = createDbConnection({ url: databaseUrl });

// no scope: runs, but returns 0 tenant rows
await db.unsafe("SELECT id FROM invoices WHERE status = 'open'");

// scope tenant A: the TenantDb filter and the policy agree
const tenantDb = createTenantDb({ db, tenantId });
const openInvoices = await tenantDb.selectMany(invoiceTable, { status: "open" });
```

</details>

<a id="escape-hatches"></a>

<a id="statement-path"></a>

<details>
<summary>Escape hatches and their Postgres scope</summary>

Each declared escape hatch also decides the Postgres scope:

| Declaration | Scope in Postgres | Reads | Writes |
|---|---|---|---|
| none (`ctx.db`) | tenant of the call | own tenant; system tenant rows only on `systemRowsReadable` tables | own tenant only |
| `escapeHatch: { reason, grants: ["crossTenantReads"] }` → `ctx.crossTenantReads` | system, with the reason | every tenant, through `selectMany`, `fetchOne` and `count` | none |
| `escapeHatch: { reason, grants: ["unsafeRaw"] }` → `ctx.db.unsafeRaw()` | scope of the TenantDb (tenant of the call in tenant mode) | own tenant; system tenant rows only on `systemRowsReadable` tables | own tenant only |
| same grant → `ctx.db.unsafeRawAllTenants()` | system, with the reason | every tenant | every tenant |
| `escapeHatch: { reason, grants: ["streamArchive"] }` → `ctx.events.archive` / `restore` | unchanged | none | archives or restores a stream of the own tenant; archive takes `expectedVersion` or `blindArchiveReason`, each use lands in the escape-hatch audit log |
| `r.systemScope()` → `ctx.systemDb` | system | every tenant | every tenant |
| `r.multiStreamProjection({ crossTenant: { targetTenant, reason } })` | target tenant for the writes | the events of every tenant, through the apply | read-model rows only into the target tenant; events appended with `ctx.unsafeAppendEvent` land in the stream of the triggering event, i.e. its source tenant |

A statement from `ctx.db` passes four layers on its way to Postgres:

1. `boundRunner` (`tenant-db-runner-binding.ts`) applies the personal-data gate, binds the projection registry and carries the executor write capability.
2. `withRowLevelSecurityScope` (`row-level-security-scope.ts`) sets the scope of the statement; the innermost scope wins.
3. `enforceRowLevelSecurity` (`row-level-security-connection.ts`) runs BEGIN, `set_config`, the statement and COMMIT pipelined on one reserved connection outside a transaction. Inside a transaction it sets `kumiko.scope` only when the scope changes.
4. The savepoint serialization (`transaction-serialization.ts`) makes a statement on a transaction wait for the savepoints opened before it.

The layers stay separate because each carries exactly one concern.

`ctx.crossTenantReads` is the narrow choice for a handler or job that only has to look at other tenants, for example a cron that asks "does any tenant have open work?":

```ts illustration
r.job({
  name: "reminders:scan",
  trigger: { cron: "0 7 * * *" },
  escapeHatch: {
    reason: "daily scan for overdue reminders across all tenants",
    grants: ["crossTenantReads"],
  },
  handler: async (_payload, ctx) => {
    const overdue = await ctx.crossTenantReads?.count(reminderTable, { status: "overdue" });
    ctx.obs.log.info("overdue reminders", { overdue });
  },
});
```

</details>

<a id="reasons-and-the-guard"></a>

<details>
<summary>Escape hatch pitfalls, reasons and the guard</summary>

Pitfalls:

- `ctx.crossTenantReads` is `undefined` without the grant. It is also `undefined` during member resolution and inside an agent tool call, including nested dispatches, so a tool call never reads across tenants. For `define*` handlers that declare the grant the field is typed as present; without it the call ends at entry with `access_denied` or `internal_error`.
- `grants: ["crossTenantReads"]` does not unlock `ctx.db.unsafeRaw()`. The reverse holds: an `unsafeRaw` grant implies `crossTenantReads`, because the raw runner reads everything anyway.
- Every call is reported as `cross-tenant-read`. The audit log keeps one entry per report window and handler; the metric counts each call.
- An `escapeHatch` without `grants` unlocks every grant. Name the grants you need.
- `RawDbClient` is typed: `unsafe(sql, params?)` returns `readonly unknown[]` and `begin(fn)` passes a `DbTx`. Validate the rows before you use them.

A system scope always names a reason (`runInSystemRowLevelSecurityScope(reason, fn)`, `systemScopedRunner(runner, reason)`); an empty reason throws. The functions that set a scope are not on the public `db` subpath: framework packages import them from `@cosmicdrift/kumiko-framework/internal/row-level-security`, and tests get them from `@cosmicdrift/kumiko-testing/helpers`. The guard `internal-subpath-imports` rejects `internal/*` imports outside the framework repo, the scope setters from `testing/helpers` outside test files and a system scope without a literal reason.

</details>

<a id="schema-and-boot-checks"></a>

<details>
<summary>Schema, boot checks and how to verify on a database</summary>

`kumiko-schema generate`, `validate` and `apply` read the value through the managed `kumiko/schema.ts`; pass `appConfig.rowLevelSecurity` to `runProdApp` (the scaffolded server entry does). The schema apply, in production the migrate init container, creates the policies; there is no manual step. To go back, set `"off"` and run `kumiko-schema generate`: the migration disables row level security and drops the policies. With `"on"`, boot fails when the database role has SUPERUSER or BYPASSRLS, because Postgres then skips every policy, and when a tenant table lacks ENABLE, FORCE or one of the two policies. The framework does not change owners or grants in production: create the app role with NOSUPERUSER NOBYPASSRLS as part of the database setup. FORCE makes the policies apply to the table owner as well.

Check it on a database: `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = '<table>'` shows the flags, `SELECT policyname, permissive, cmd FROM pg_policies WHERE tablename = '<table>'` the policies, and `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user` the role.

</details>

<a id="event-store-is-append-only-in-the-database"></a>

<a id="rolling-back-rolling-deploys-and-manual-fixes"></a>

<details>
<summary>Event store triggers, rollback and manual fixes</summary>

A trigger on `kumiko_events` (UPDATE, DELETE, TRUNCATE), `kumiko_snapshots` and `kumiko_archived_streams` (DELETE, TRUNCATE) raises an error unless the transaction sets `kumiko.es_maintenance`. INSERT is never blocked, and snapshots and archived streams stay updatable because the framework upserts them. The framework primitives that legitimately change these tables (event retention, forget and scrub, stream transfer, PII backfill, aggregate-type removal, `restoreStream`, the test reset) set it through `withEsMaintenance` in `packages/framework/src/db/queries/es-maintenance.ts`; the guard `RLS-Session-Settings` allows writing that setting nowhere else. An app's own maintenance script wraps its statements in `withEsMaintenance(db, (tx) => ...)`.

This is not a hard security boundary: the app role owns the tables and can drop the trigger or set the setting itself. It is a second lock against accidental or injected raw writes. `createEventsTable` installs it, so `kumiko schema apply` brings it to existing databases; check it with `SELECT tgname FROM pg_trigger WHERE tgrelid = 'kumiko_events'::regclass AND NOT tgisinternal`.

To go back to a framework version without the trigger after `kumiko schema apply`, remove the six triggers first, otherwise retention, forget, cleanup and PII re-encryption fail on the old code:

```sql
DROP TRIGGER IF EXISTS kumiko_events_guard_rows ON kumiko_events;
DROP TRIGGER IF EXISTS kumiko_events_guard_truncate ON kumiko_events;
DROP TRIGGER IF EXISTS kumiko_snapshots_guard_rows ON kumiko_snapshots;
DROP TRIGGER IF EXISTS kumiko_snapshots_guard_truncate ON kumiko_snapshots;
DROP TRIGGER IF EXISTS kumiko_archived_streams_guard_rows ON kumiko_archived_streams;
DROP TRIGGER IF EXISTS kumiko_archived_streams_guard_truncate ON kumiko_archived_streams;
```

During a rolling deploy, pods still on the old code can have a maintenance writer abort briefly with "is blocked: the event store is append-only"; it runs again after the rollout. A manual correction in psql sets the exception in the same transaction: `BEGIN; SET LOCAL kumiko.es_maintenance = 'on'; <statement>; COMMIT;`.

</details>
