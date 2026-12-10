---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-testing": minor
"@cosmicdrift/kumiko-bundled-features": minor
---

The database now refuses UPDATE, DELETE and TRUNCATE on the event-store tables outside the framework's own maintenance primitives.

<!-- kumiko-changes
feature: event-store
type: breaking
title: Event-store tables are append-only in the database
detail: A trigger on kumiko_events (UPDATE, DELETE, TRUNCATE), kumiko_snapshots (DELETE, TRUNCATE) and kumiko_archived_streams (DELETE, TRUNCATE) rejects those statements unless the transaction sets kumiko.es_maintenance. INSERT is never blocked; snapshots and archived streams stay updatable because they are upserted. Retention, forget, scrub, stream transfer, PII backfill, aggregate-type removal, restoreStream and the test reset set the exception themselves. It is a second lock against accidental or injected raw SQL, not a security boundary: the app role owns the tables and can drop the trigger. The trigger is installed by `kumiko schema apply` (createEventsTable); until then nothing is blocked.
migration: Run `kumiko schema apply` to install the trigger. A maintenance script or a test that writes these tables with raw SQL (including `TRUNCATE kumiko_events` in a test reset) must wrap the statement in `withEsMaintenance(db, (tx) => ...)` from `@cosmicdrift/kumiko-framework/db`; tests should prefer `resetTestTables(db, [..., eventsTable])`. Only the guard-checked helper may set kumiko.es_maintenance. Before going back to an older framework version, drop the six triggers (DROP TRIGGER IF EXISTS kumiko_events_guard_rows, kumiko_events_guard_truncate, kumiko_snapshots_guard_rows, kumiko_snapshots_guard_truncate, kumiko_archived_streams_guard_rows, kumiko_archived_streams_guard_truncate, each ON its table), otherwise retention, forget, cleanup and PII re-encryption fail. During a rolling deploy, pods on the old code can abort such a maintenance run briefly; it works again after the rollout. A manual psql fix runs SET LOCAL kumiko.es_maintenance = on in the same transaction.
affects: withEsMaintenance, enableEsMaintenance, resetTestTables
-->
