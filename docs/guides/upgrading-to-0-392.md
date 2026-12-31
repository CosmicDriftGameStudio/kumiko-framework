---
status: reference
verified: 2026-12-01
evidence: "docs/reference/migration-guide.md sections 0.389.0, 0.390.0 and 0.392.0; packages/framework/src/changes.json 0.390.0 entries (ctx-namespaces and feature-ast-package are manual steps); packages/framework/src/db/error-codes, row-level-security-boot-check.ts; packages/framework/package.json (meilisearch peer)"
---

# Upgrading to 0.392: before and after

Move an app from 0.388 or older to 0.392. Do the five steps in order; the code before and after each change is below.

## Steps

1. Bump the framework, run `bun kumiko-upgrade --apply`, then `bun kumiko sync-managed --write`.
2. Rewrite the context namespaces and the feature AST imports by hand.
3. Fix the database driver changes by hand. Also remove `DB_PROVIDER` from every environment; boot refuses it.
4. Generate and commit the row level security migration:

```bash {2}
bun kumiko sync-managed --write
bunx kumiko-schema generate row-level-security
```

5. Run the integration tests.

Without that migration the app refuses to boot. The database role must have neither SUPERUSER nor BYPASSRLS.

## What changed

| Change | What you do | Release |
| --- | --- | --- |
| [New database driver](#bunsql-replaces-postgres-js-03890) | read error codes through helpers, needs Bun 1.4.4 | 0.389.0 |
| [Row level security on](#row-level-security-on-by-default-03900) | give raw reads a tenant scope | 0.390.0 |
| [`ctx` namespaces](#handler-context-namespaces-03900) | rename `ctx.write` to `ctx.dispatch.write` and so on | 0.390.0 |
| [Feature AST package](#feature-ast-in-its-own-package-03900) | change imports | 0.390.0 |
| [Meilisearch](#meilisearch-is-an-optional-peer-03900) | add it yourself if you use it | 0.390.0 |
| [Fewer exports](#smaller-public-exports-03900) | declare removed types yourself | 0.390.0 |
| [Dockerfile](#managed-dockerfile-reads-the-registry-token-as-a-secret-03920) | pass the token as a build secret | 0.392.0 |

## Bun.SQL replaces postgres-js (0.389.0)

<details>
<summary>Error codes, removed options and types, before and after</summary>

`createDbConnection` opens a Bun.SQL pool and needs Bun 1.4.4 or newer. Error codes changed shape, so read them only through the helpers:

```ts illustration
// before
try { await insert(); } catch (err) {
  if (err.code === "23505" && err.constraint_name === "users_email_key") return conflict();
  if (err.code === "CONNECTION_CLOSED") return retryLater();
}

// after
import { extractPgError, isUniqueViolation } from "@cosmicdrift/kumiko-framework/db";
import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";

try { await insert(); } catch (err) {
  if (isUniqueViolation(err) && extractPgError(err)?.constraint_name === "users_email_key") return conflict();
  if (errorCodeOf(err) === "ERR_POSTGRES_CONNECTION_CLOSED") return retryLater();
}
```

Also: drop `onNotice` from `createDbConnection`, remove `DB_PROVIDER` from every environment (boot refuses any value), and remove `postgres` from your dependencies unless your own code imports it. Types named `postgres.Sql` become `SQL` from `"bun"` or the `DbConnection` alias.

</details>

## Row level security on by default (0.390.0)

<details>
<summary>Migration, raw reads and cross-tenant writes</summary>

Every tenant table gets Postgres policies, and a statement without a tenant scope sees no tenant rows.

```bash
# once, in the app repo, with the bump
bun kumiko sync-managed --write
bunx kumiko-schema generate row-level-security   # ENABLE/FORCE ROW LEVEL SECURITY and the policies
```

Commit the generated migration with the bump. Without the migration the app refuses to boot and names the unprotected tables. The database role must have neither SUPERUSER nor BYPASSRLS.

Code that read tenant tables on a raw connection needs a scope:

```ts illustration
// before: a script read every tenant's invoices on the pool
const { db } = createDbConnection({ url });
const rows = await db.unsafe("SELECT * FROM invoices WHERE status = 'open'");

// after: scope it to the tenant (0 rows otherwise)
const tenantDb = createTenantDb({ db, tenantId });
const rows = await tenantDb.selectMany(invoiceTable, { status: "open" });
```

A command that wrote an entity row for another tenant through `ctx.db` now fails with SQLSTATE 42501; move that write to `ctx.systemDb.acknowledgeCrossTenant` in an `r.systemScope()` feature. A job that only reads across tenants takes `grants: ["crossTenantReads"]`. Details and the escape hatch table: [security defaults](/en/guides/security-defaults/#row-level-security). To go back temporarily, set `rowLevelSecurity: "off"` in `kumiko.config.ts` and generate again.

</details>

## Handler context namespaces (0.390.0)

<details>
<summary>Code before and after, and every moved member</summary>

The flat members of `ctx` moved into namespaces, without aliases. There is no codemod; rewrite them by hand:

```ts illustration
// before
handler: async (event, ctx) => {
  await ctx.write("billing:write:invoice:close", { id: event.payload.invoiceId });
  await ctx.appendEvent({ type: "task-closed", aggregateId: event.payload.id, aggregateType: "task", payload: {} });
  ctx.scheduleAfterCommit(() => ctx.log.info("task closed", { tenantId: ctx._tenantId }));
  await ctx.redis.del(`task:${event.payload.id}`);
};

// after
handler: async (event, ctx) => {
  await ctx.dispatch.write("billing:write:invoice:close", { id: event.payload.invoiceId });
  await ctx.events.append({ type: "task-closed", aggregateId: event.payload.id, aggregateType: "task", payload: {} });
  ctx.lifecycle.afterCommit?.(() => ctx.obs.log.info("task closed", { tenantId: ctx.user.tenantId }));
  await ctx.services.redis?.del(`task:${event.payload.id}`);
};
```

| Before | After |
|---|---|
| `ctx.query`, `write`, `queryAs`, `writeAs`, `queryAsMember`, `queryProjection` | `ctx.dispatch.*` |
| `ctx.appendEvent`, `loadAggregate`, `archiveStream`, ... | `ctx.events.append`, `load`, `archive`, ... |
| `ctx.log`, `tracer`, `metrics`, `metricsFor` | `ctx.obs.*` |
| `ctx.scheduleAfterCommit`, `scheduleAfterRollback`, `signal` | `ctx.lifecycle.afterCommit`, `afterRollback`, `signal` |
| `ctx.configFor`, `forTenant` | `ctx.tenants.config`, `writeTarget` |
| `ctx.redis`, `secrets`, `files`, `kms`, `jobRunner`, ... | `ctx.services.*` |
| extra keys of your `extraContext` | `ctx.services.extensions` |
| `ctx.dbOutsideTransaction` | `ctx.db.outsideTransaction` |
| `ctx._tenantId`, `ctx.systemUser` on a handler | `ctx.user.tenantId`, `ctx.user` |

Hooks now receive the `HandlerContext` too. Watch for spread literals, untyped receivers and a handler context passed to a function typed `AppContext`: a search for the old member names will not find them. Hand-built test contexts take `services`, `lifecycle` and `tenants` from `bridgeStub({ services })`. The namespace overview is in [Handler context and embedded fields](handler-context-and-embedded-fields.md).

</details>

## Feature AST in its own package (0.390.0)

```ts illustration {2,3}
// after (add @cosmicdrift/kumiko-feature-ast to the dependencies)
import { parseFeatureFile, PATTERN_LIBRARY } from "@cosmicdrift/kumiko-feature-ast";
import { runCodemod } from "@cosmicdrift/kumiko-feature-ast/codemod";
```

<details>
<summary>Imports before and after</summary>

```ts illustration
// before
import { parseFeatureFile, PATTERN_LIBRARY } from "@cosmicdrift/kumiko-framework/engine";
import { runCodemod } from "@cosmicdrift/kumiko-framework/engine/codemod";

// after (add @cosmicdrift/kumiko-feature-ast to the dependencies)
import { parseFeatureFile, PATTERN_LIBRARY } from "@cosmicdrift/kumiko-feature-ast";
import { runCodemod } from "@cosmicdrift/kumiko-feature-ast/codemod";
```

Change the imports and add the dependency by hand. The framework no longer installs `ts-morph`.

</details>

## meilisearch is an optional peer (0.390.0)

```bash
# only apps that import @cosmicdrift/kumiko-framework/search/meilisearch
bun add meilisearch@^0.58.0
```

Without it that import fails at boot with a message naming the package. Apps without the Meilisearch adapter need nothing.

## Smaller public exports (0.390.0)

If an import breaks after the bump, declare the few fields your code reads.

<details>
<summary>Which names were removed, before and after</summary>

A name stays exported from a framework subpath only if some package, sample or app outside the framework imports it from there; 1236 unused names were removed from their subpaths. If an import breaks after the bump:

```ts illustration
// before: a removed internal type
import type { SeedTenantRow } from "@cosmicdrift/kumiko-framework/es-ops";

// after: declare the few fields your code reads
type TenantSeedRow = { readonly id: string; readonly key: string; readonly name: string };
```

The migration guide lists every removed name per subpath. If you need one back, open an issue on the framework; names added since 0.389.0 stayed public.

</details>

## Managed Dockerfile reads the registry token as a secret (0.392.0)

`kumiko-upgrade --apply` rewrites `deploy/Dockerfile`. Builds pass the token with `docker build --secret id=npm_auth_token,env=NPM_AUTH_TOKEN` (or `secrets:` in `docker/build-push-action`) instead of a build arg.

## Details

<details>
<summary>Releases, full migration guide and upgrade notes</summary>

Releases 0.389 to 0.392 (2026-10-23 to 2026-10-25) changed the Postgres driver, turned row level security on, grouped the handler context into namespaces and shrank the public exports. This page shows each change as code before and after. The full list with every renamed member is in the migration guide (`docs/reference/migration-guide.md` in the framework repo).

Order for an app on 0.388 or older:

1. Bump the framework and run `bun kumiko-upgrade --apply`. It lists the open manual steps (context namespaces, feature AST imports) with their migration text; the codemods for those two are removed. Run `bun kumiko sync-managed --write` for the managed files.
2. Rewrite the context namespaces and the feature AST imports by hand.
3. Fix the driver changes by hand (no codemod).
4. Generate and commit the row level security migration.
5. Run the integration tests: they now run as a role without superuser rights and catch raw queries without a tenant scope.

</details>
