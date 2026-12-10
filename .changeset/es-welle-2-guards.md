---
"@cosmicdrift/kumiko-guards": minor
---

Guards wave 2: raw-SQL and direct-entity-write guards no longer miss common spellings, and SQL migrations are checked for event-store writes and RLS weakening.

<!-- kumiko-changes
feature: guards
type: breaking
title: guard-raw-sql finds every spelling of .unsafe and asRawClient, and ignores comments properly
detail: The scan parses the file instead of matching a line. raw.unsafe.bind(raw), const { unsafe } = raw, raw["unsafe"](...), a line break before the parenthesis, an aliased or referenced asRawClient and a call after a block comment on the same line are all reported. Names inside comments and strings are not.
migration: Replace the raw call with a typed db/query helper or add the usual raw-sql marker and freeze it in .kumiko-raw-sql-baseline.json. Code that hid behind one of these spellings now fails the guard.
affects: .unsafe, asRawClient
-->

<!-- kumiko-changes
feature: guards
type: breaking
title: guard-direct-entity-writes sees aliased, namespaced and method-form helpers and scans .tsx
detail: import { updateMany as um }, queries.updateMany(db, table), db.insertOne(table, row) and ctx.db.updateMany(table, ...) on an event-fed table are reported like the bare helper call. .tsx files (and seeds/**/*.tsx) are scanned, .test.tsx files are excluded like .test.ts.
migration: Write event-fed tables through the entity write handlers or inside an r.projection apply; the guard now fails the spellings that slipped through.
affects: insertOne, updateMany, deleteMany, insertMany, upsertOne
-->

<!-- kumiko-changes
feature: guards
type: breaking
title: SQL migrations are checked for writes to the event store and for RLS weakening
detail: RLS-Session-Settings Guard now also fails any .sql file under a migrations/ directory that runs INSERT, UPDATE, DELETE, MERGE, TRUNCATE, COPY FROM, DROP TABLE, DISABLE TRIGGER or DROP CONSTRAINT on kumiko_events, kumiko_snapshots or kumiko_archived_streams, that runs DISABLE or NO FORCE ROW LEVEL SECURITY without turning it back on in the same file, or that drops a policy without creating one of the same name on the same table afterwards (dropping kumiko_system_tenant_read is allowed).
migration: Move event-store changes into a framework migration step. Keep a policy drop together with its CREATE POLICY in the same migration.
affects: kumiko_events, kumiko_snapshots, kumiko_archived_streams, ROW LEVEL SECURITY, POLICY
-->
