---
status: reference
verified: 2026-11-17
---

# Expand/Contract for managed-projection changes

How to make a destructive change to a managed (`r.entity`/`r.projection`)
table across two releases instead of one, when a same-release `DROP+CREATE`
is a risk you want to avoid.

## When this applies

`migrate-generator` classifies a managed-table change as **in-place-unsafe**
(`managedChangeRequiresRecreate`) for: a dropped column, a new `NOT NULL`
column without a default, a new `UNIQUE` index, `SET NOT NULL`, or a column
type change. The generated migration `DROP+CREATE`s the table and queues a
rebuild — the generator itself now warns on this in the generated SQL,
naming the trigger(s) and pointing here.

That rebuild is **not free of risk today**: the shadow-schema swap
(kumiko-framework#401) and live-tail catch-up (kumiko-framework#404) only
protect the rebuild itself, not the time before it. On the migration path the
`DROP+CREATE` commits first and the table is filled only afterwards by the
rebuild in the same `schema apply`, so every reader (including still-running
old-version pods mid rolling-deploy) sees an empty table, empty lists and 404s
on details, for the whole rebuild duration (minutes to hours on large streams).
It is therefore **not** zero-downtime, and an old pod also cannot read a shape
it doesn't know about. And if the change is a `NOT NULL`
column whose value isn't yet on every event in the stream, the replay-insert
fails outright (see "Scope limit" below) — that's not a maintenance-window
problem, it's a broken rebuild.

Splitting the change across two releases removes the broken rebuild, and
release N has no empty table at all, because it only adds a nullable column.
Release N+1 still recreates the table, so lists are empty until its rebuild
finishes. Plan that release for a quiet hour, or leave the column nullable and
skip N+1.

For a small or empty projection without rolling-deploy traffic, the
`DROP+CREATE` + rebuild the generator already does is simpler. Skip this guide.

### Where the rebuild runs

In production the deploy step runs `schema apply` through your app's `bin/kumiko.ts`, which knows your features, so it rebuilds the tables right there. `bunx kumiko-schema apply` on your machine does not know them: it applies the SQL and only queues the rebuild, so the table stays empty. Run the queued rebuild locally with `bun bin/kumiko.ts schema apply`.

## Managed projections are not a relational table

The classic Expand/Contract recipe (add nullable column, `UPDATE`-backfill
with SQL, flip `NOT NULL`) assumes you can backfill with a direct write.
A managed table is an event-stream derivative — a direct SQL backfill row
gets silently wiped on the next rebuild, because rebuild only reconstructs
what the *events* carry (see [entity write patterns](../reference/entity-write-patterns.md) for the general
direct-write-vs-rebuild failure mode). The backfill has to happen in event
terms, not in table terms.

## The pattern

### Release N — Expand

1. Add the column to the entity schema as **nullable**, no default required.
   This is in-place-safe (`ADD COLUMN`, no recreate, no rebuild).
2. Update the write path (executor / handler) so every new `create`/`update`
   emits the field going forward.
3. Give the historical events the field too, so a rebuild reconstructs it
   for every row — pick one:
   - **Upcaster**: register a migration on the event's schema version that
     derives/defaults the field for older stored payloads. Replay then
     produces the value for every row, old and new, without touching
     application data. For `<entity>.created/updated/...` events, set
     `eventVersion: 2` plus `eventMigrations: [{ fromVersion: 1, toVersion: 2,
     transform }]` on `r.entity`; the transform receives a row-shaped field
     record (possibly partial) and is applied to `changes` and `previous` too.
     `pii` and `encrypted` fields reach the transform as the stored ciphertext
     envelope, which is bound to the field name: keep them under the same key
     and never rename them or derive new values from them. A renamed or
     computed value cannot be decrypted afterwards, and the failure only
     shows on rebuild or aggregate load with real data. Renaming a
     `pii`/`encrypted` field needs a real `update()` backfill instead.
   - **Backfill via real writes**: if the value can't be derived from what's
     already on the event, issue actual `update()` calls for existing rows
     so the field lands via a real `<entity>.updated` event — never write
     the column directly.
4. Trigger a rebuild (`enqueueProjectionRebuild("<projection>")`,
   kumiko-framework#362) to confirm the shadow build now populates the
   column for the full stream. This already runs online via the shadow-swap
   mechanism — no separate maintenance step.

### Verify before N+1

Confirm every live row's event stream carries the field — e.g. query the
projection for `NULL`s after the rebuild, or check upcaster coverage against
the event version range in the stream. Don't flip to `NOT NULL` on a
guess.

### Release N+1 — Contract

Set the column `NOT NULL` (and drop the old column on a rename). The
generator still emits `DROP+CREATE` for this step — `managedChangeRequiresRecreate`
doesn't know about your two-release split, only about the single diff it's
looking at. What's different is that the replay now succeeds cleanly: every
event in the stream carries the field, so there's no NOT-NULL violation
mid-replay. The table is still empty between `DROP+CREATE` and the end of the
rebuild, as described under "When this applies".

`kumiko-schema generate` refuses a single diff that drops and adds columns on an entity table while the entity's `eventVersion` is not higher than in the last `snapshot.json`: a rebuild skips payload keys that are no longer fields, so a rename without an `eventMigrations` step would lose every historical value. Do the rename in one release by raising `eventVersion` with a step that maps the old field to the new one, or split it as above. An unrelated drop and add go into two migrations. A pure drop is accepted, because the values stay in the events.

A rename of a pii field must not happen in a migration, because the ciphertext is bound to the field name and a migration cannot re-seal it: every old value would become unreadable. The boot checks only the declarative form of `r.defineEvent` migrations (`rename: { old: "new" }` naming a `piiFields` entry is a boot error). The `eventMigrations` of an entity are plain functions, so nothing checks them: there it is a rule for you. A step must pass `pii` and `encrypted` fields through under the same key and never rename or derive from them. To change a pii field, add a new pii field and let a write handler or data job re-encrypt the value into it.

## Scope limit

If the value genuinely cannot be derived or backfilled from the event
stream — the events never recorded it and there's no legitimate way to
reconstruct it after the fact — this is a data-migration problem, not a
schema-migration problem. Expand/Contract doesn't solve that; you need a
real backfill source (an external system, a manual data entry pass) before
any of this applies.

## Unmanaged tables

`r.storeTable` tables are real, non-derived data — the generator never
recreates them, and the standard relational Expand/Contract (`ADD COLUMN`
nullable → SQL `UPDATE` backfill → `SET NOT NULL`) applies as-is. No event
concerns.
