---
status: reference
verified: 2026-12-30
---

# Expand/Contract for managed-projection changes

Rename or drop a column of an entity table in two releases, so the rebuild cannot break and the first release never shows empty lists.

For a small or empty table without rolling deploys you do not need this: the generated `DROP+CREATE` and rebuild is simpler.

Never write the column directly with SQL: the next rebuild wipes it. The example renames `title` to `subject` on a `ticket`.

<a id="the-pattern"></a>

## 1. Release N: add the new field

Add `subject` as **nullable**. In the definition of the `ticket` entity (your record type), raise `eventVersion` and copy the old value:

```ts illustration {6,7}
eventVersion: 2,
eventMigrations: [
  {
    fromVersion: 1,
    toVersion: 2,
    transform: (fields) =>
      fields["title"] === undefined ? fields : { ...fields, subject: fields["title"] },
  },
],
```

A `preSave` hook (your function, run before each save) copies the value on every create and update. Screens keep using `title`. Generate and apply the migration as usual.

`pii` and `encrypted` fields cannot be copied like this: add a new field and re-encrypt with a write handler.

## 2. Check before the next release

When every instance runs release N, rebuild the projection:

```bash
bun kumiko project rebuild tickets:projection:ticket-entity
```

Then look for `NULL` in `subject`. Do not continue while there are any.

## 3. Release N+1: remove the old field

Remove `title` and the hook and make `subject` required. Keep `eventVersion` and the copy step, because old events still hold `title`.

The table is recreated and lists stay empty until the rebuild ends, so pick a quiet hour, or leave the field nullable and skip this release.

## Details

<a id="when-this-applies"></a>

<details>
<summary>When the generator recreates a table and why that is risky</summary>

How to make a destructive change to a managed (`r.entity`/`r.projection`)
table across two releases instead of one, when a same-release `DROP+CREATE`
is a risk you want to avoid.

`migrate-generator` classifies a managed-table change as **in-place-unsafe**
(`managedChangeRequiresRecreate`) for: a dropped column, a new `NOT NULL`
column without a default, a new `UNIQUE` index, `SET NOT NULL`, or a column
type change. The generated migration `DROP+CREATE`s the table and queues a
rebuild — the generator itself now warns on this in the generated SQL,
naming the trigger(s) and pointing here.

That rebuild is **not free of risk**. The `DROP+CREATE` commits first and the
table is filled only afterwards by the rebuild in the same `schema apply`. Until
then every reader, including still running old pods, sees an empty table: empty
lists and 404s on details, for as long as the rebuild takes (it grows with the
number of events). So it is **not** zero downtime, and an old pod also cannot
read a shape it does not know. And if the change is a `NOT NULL` column whose
value is not on every event in the stream, the replay insert fails (see "Scope
limit" below). That is a broken rebuild, not a maintenance window problem.

Splitting the change across two releases removes the broken rebuild, and
release N has no empty table at all, because it only adds a nullable column.
Release N+1 still recreates the table, so lists are empty until its rebuild
finishes. Plan that release for a quiet hour, or leave the column nullable and
skip N+1.

For a small or empty projection without rolling-deploy traffic, the
`DROP+CREATE` + rebuild the generator already does is simpler. Skip this guide.

</details>

<a id="where-the-rebuild-runs"></a>

<a id="managed-projections-are-not-a-relational-table"></a>

<details>
<summary>Running the rebuild locally and why SQL backfill does not work</summary>

In production the deploy step runs `schema apply` through your app's `bin/kumiko.ts`, which knows your features, so it rebuilds the tables right there. `bunx kumiko-schema apply` on your machine does not know them: it applies the SQL and only queues the rebuild, so the table stays empty. Run the queued rebuild locally with `bun bin/kumiko.ts schema apply`.

The classic Expand/Contract recipe (add nullable column, `UPDATE`-backfill
with SQL, flip `NOT NULL`) assumes you can backfill with a direct write.
A managed table is an event-stream derivative — a direct SQL backfill row
gets silently wiped on the next rebuild, because rebuild only reconstructs
what the *events* carry (see [entity write patterns](../reference/entity-write-patterns.md) for the general
direct-write-vs-rebuild failure mode). The backfill has to happen in event
terms, not in table terms.

</details>

<a id="release-n--expand"></a>

<details>
<summary>Release N: full feature code</summary>

Add `subject` as **nullable** next to `title`. This is in place (`ADD COLUMN`, no
recreate, no rebuild). Raise `eventVersion` and add a step that copies the old
value, so a rebuild fills `subject` for old events too. A `preSave` hook copies
it on every new create and update:

```ts illustration
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityUpdateHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";

const ticketEntity = createEntity({
  name: "ticket",
  eventVersion: 2,
  eventMigrations: [
    {
      fromVersion: 1,
      toVersion: 2,
      transform: (fields) =>
        fields["title"] === undefined ? fields : { ...fields, subject: fields["title"] },
    },
  ],
  fields: {
    title: createTextField({ required: true, personal: false, reason: "is_business_data" }),
    subject: createTextField({ personal: false, reason: "is_business_data" }),
  },
});

const write = { access: { roles: ["Admin"] } } as const;

export const ticketsFeature = defineFeature("tickets", (r) => {
  r.entity(ticketEntity);
  const create = r.writeHandler(defineEntityCreateHandler("ticket", ticketEntity, write));
  const update = r.writeHandler(defineEntityUpdateHandler("ticket", ticketEntity, write));

  r.hook({
    type: "preSave",
    target: [create, update],
    handler: async (changes) =>
      "title" in changes ? { ...changes, subject: changes["title"] } : changes,
  });
});
```

The step also runs on the `changes` and `previous` parts of update events, so it
leaves the object alone when `title` is not in it. Screens keep using `title` in
this release. Generate and apply the migration as usual.

`pii` and `encrypted` fields cannot be copied like this, see below. If a value
cannot be derived from the event, write it with real `update()` calls. Never write
the column directly.

</details>

<a id="verify-before-n1"></a>

<details>
<summary>Other ways to rebuild the projection</summary>

When every instance runs release N, rebuild the projection. Rows from before the
release get `subject` this way. The rebuild fills a second table and swaps it in,
so lists stay filled. The projection of an entity table is named
`<feature>:projection:<entity>-entity`. Run the rebuild command from above in
the app directory with the app's environment and `DATABASE_URL`.

In a running app with the `jobs` feature, a `SystemAdmin` can instead call the
write handler `jobs:write:trigger`:

```json
{ "jobName": "jobs:job:projection-rebuild", "payload": { "projection": "tickets:projection:ticket-entity" } }
```

From your own server code, `enqueueProjectionRebuild(name, { db, registry, jobRunner })`
from `@cosmicdrift/kumiko-framework/migrations` does the same. It starts that job
when `jobs` is mounted and you pass `jobRunner`, and rebuilds right away
otherwise.

</details>

<a id="release-n1--contract"></a>

<details>
<summary>Release N+1: full entity code and the generator checks</summary>

Remove `title` and the hook, make `subject` required, and use `subject` in your
handlers and screens. Keep `eventVersion` and the step: old events still hold
`title`.

```ts illustration
import { createEntity, createTextField } from "@cosmicdrift/kumiko-framework/engine";

const ticketEntity = createEntity({
  name: "ticket",
  eventVersion: 2,
  eventMigrations: [
    {
      fromVersion: 1,
      toVersion: 2,
      transform: (fields) =>
        fields["title"] === undefined ? fields : { ...fields, subject: fields["title"] },
    },
  ],
  fields: {
    subject: createTextField({ required: true, personal: false, reason: "is_business_data" }),
  },
});
```

The generator emits `DROP+CREATE` for this step. It only looks at this one diff,
not at your two releases. The replay succeeds, because every event now yields
`subject`. The table is still empty between `DROP+CREATE` and the end of the
rebuild, as described under "When the generator recreates a table and why that is risky".

`kumiko-schema generate` refuses a single diff that drops and adds columns on an entity table while the entity's `eventVersion` is not higher than in the last `snapshot.json`: a rebuild skips payload keys that are no longer fields, so a rename without an `eventMigrations` step would lose every historical value. Do the rename in one release by raising `eventVersion` with a step that maps the old field to the new one, or split it as above. An unrelated drop and add go into two migrations. A pure drop is accepted, because the values stay in the events.

</details>

<details>
<summary>Renaming personal data fields</summary>

A rename of a pii field must not happen in a migration, because the ciphertext is bound to the field name and a migration cannot re-seal it: every old value would become unreadable. The boot checks only the declarative form of `r.defineEvent` migrations (`rename: { old: "new" }` naming a `piiFields` entry is a boot error). The `eventMigrations` of an entity are plain functions, so nothing checks them: there it is a rule for you. A step must pass `pii` and `encrypted` fields through under the same key and never rename or derive from them. To change a pii field, add a new pii field and let a write handler or data job re-encrypt the value into it.

</details>

<a id="scope-limit"></a>

<details>
<summary>Values the events never recorded</summary>

If the value genuinely cannot be derived or backfilled from the event
stream — the events never recorded it and there's no legitimate way to
reconstruct it after the fact — this is a data-migration problem, not a
schema-migration problem. Expand/Contract doesn't solve that; you need a
real backfill source (an external system, a manual data entry pass) before
any of this applies.

</details>

<a id="unmanaged-tables"></a>

<details>
<summary>Unmanaged tables</summary>

`r.storeTable` tables are real, non-derived data — the generator never
recreates them, and the standard relational Expand/Contract (`ADD COLUMN`
nullable → SQL `UPDATE` backfill → `SET NOT NULL`) applies as-is. No event
concerns.

</details>
