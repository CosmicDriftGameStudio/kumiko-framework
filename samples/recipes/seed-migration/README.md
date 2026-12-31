# Data migration for event sourcing example

File-based migrations for Event-Sourcing operations — like `bunx kumiko-schema apply`, but for aggregate-state-changes after the initial seed.

## What it shows

- **`seedsDir`** in `runProdApp({ seedsDir: "./seeds" })`: on boot, pending files run in date order and are recorded in `kumiko_es_operations`.
- **`SeedMigration`**: a seed file exports a `description` and `run(ctx)`. `ctx` offers `systemWriteAs` and `systemQueryAs`, which call your registered handlers as the system user, and the read helpers `findUserByEmail`, `findMembershipsOfUser`, `findTenants` and `findTemplateResources`.
- **Runs once**: the record is written after success, so the next boot skips the file.
- **Not atomic**: a failure stops the boot. What `systemWriteAs` wrote before it stays saved, only the record is missing, so the next boot runs the file again. Check before every write whether it is still needed, as both example seeds do.
- **The file name is the id**: `<date>-<slug>.ts`, for example `2026-05-20-fix-admin-roles.ts`.
- **Tenant streams**: pass the tenant as the third argument, `ctx.systemWriteAs(qn, payload, tenantId)`, when the record lives in a tenant. Without it the write fails with `version_conflict`.
- **Check before the run**: the runner compares every handler name in the seed files with the registry, so a typo is found before the first write.

Your Docker image has to contain the seed files, see `packages/framework/src/es-ops/README.md`.

## Check your seeds before you push

`scripts/smoke.ts` is a template for a check without a database. It loads each file and checks that the handlers exist and are accessible. Replace the `features` array in it with the features of your app.

```bash
bun samples/recipes/seed-migration/scripts/smoke.ts --seeds-dir ./seeds
```

```
seed: 2026-05-20-fix-admin-roles.ts
  ✓ loads: "add TenantAdmin role"
  ✓ "tenant:write:update-member-roles" registered + accessible

✓ all 1 seed-file(s) pass smoke.
```

On a mistake it names the problem and exits with code 1, so CI can run it too.

### Archive template rows

`findTemplateResources({ slug?, kind?, status?, locale?, tenantId? })` replaces a raw `SELECT … FROM read_template_resources`. It defaults to the system tenant and returns `[]` when template-resolver is not mounted:

```ts
for (const t of await ctx.findTemplateResources({ kind: "mail", status: "active" })) {
  await ctx.systemWriteAs("template-resolver:write:archive", { id: t.id }, SYSTEM_TENANT_ID, [
    "SystemAdmin",
  ]);
}
```

### Read through a query handler

Need data the read helpers don't cover? Call the app's query handler instead of querying `read_*` tables through `ctx.db`:

```ts
const events = await ctx.systemQueryAs(
  "events:query:event:list",
  { filter: { slug: "spring-meetup" } },
  tenantId,
);
```

`systemQueryAs` picks the system user like `systemWriteAs` (pass the tenant for tenant-scoped data), throws when the query fails, and the dry run checks the QN before any seed runs.

## When to reach for it

A seeder that inserts only what is missing leaves existing records alone. When the wanted data changes later, such as a new role or a corrected name, the database drifts away from your code. A seed migration writes that correction once, as normal events, and the projections follow.

## Don't reach for it when

- **You need first data on an empty system.** Use `r.config({ seeds })` and the `options.seeds` array, which insert only what is missing.
- **You change the schema.** Use `bunx kumiko-schema generate`. Seed migrations change data, not the schema.
- **You only want to read.** Use a query handler.

## How it works

1. On boot, `runProdApp` lists the `*.ts` files in `seedsDir`.
2. It reads the finished ones from `kumiko_es_operations` (`operation_type = 'seed-migration'`).
3. What is left is pending, in date order.
4. For each pending file it calls `migration.run(ctx)` and then writes the record. Every `systemWriteAs` saves on its own.
5. On failure it writes no record and stops the boot. Fix the file and start again: it runs from the top and must skip what is already done.

## CLI

```bash
# Create a migration with today's date
bunx @cosmicdrift/kumiko-cli ops seed:new fix-admin-roles

# See what ran and what is pending
bunx @cosmicdrift/kumiko-cli ops seed:status
```

The next boot runs what is pending.

## Skip a broken migration

If a broken migration blocks the boot, set `skippable: true` in the seed file and start once with the environment variable `KUMIKO_SKIP_ES_OPS_<sanitized-id>=1`. No record is written, so the next boot without the variable runs the file again. Use this for recovery only.

## See also

- **Example:** `seeds/2026-02-01-fix-admin-roles.ts` in this recipe
