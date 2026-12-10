---
status: reference
verified: 2026-11-17
evidence: "kumiko-framework#3530; pipeline/event-retention.ts (pruneEvents), bundled-features/src/audit/run-escape-hatch-retention.ts, event-store/archive.ts (archiveStream, selectArchivedAggregateIds)"
---

# Measuring and reclaiming `kumiko_events` bloat

When `kumiko_events` is much larger than the data it holds, the file carries dead space from
deleted rows. This runbook measures that, gives the space back and shows how to limit growth. It never deletes rows itself.
Events leave the log in two ways only. `pruneEvents` removes them by age, called by the audit
feature's retention job (`audit:job:escape-hatch-retention`), by an app's own retention jobs and by
`kumiko events prune --aggregate-types <a,b> [--older-than <days>] [--apply]` (default 30
days and a dry run; only `--apply` deletes). The whole-type removal (`aggregate-type-removal.ts`)
deletes every event of the named aggregate types, plus their snapshots, archived-stream marks and
dead letters, and wipes the projections fed by them; the production bundle's `events prune` takes the
same `--aggregate-types` and `--apply` but runs this removal, not the age-bound prune. Archiving a
stream does not delete its events.

## 1. Measure (read-only)

Size of the table including indexes and TOAST, next to the plain heap size:

```sql
SELECT pg_size_pretty(pg_total_relation_size('kumiko_events')) AS total,
       pg_size_pretty(pg_relation_size('kumiko_events'))       AS heap,
       pg_size_pretty(pg_indexes_size('kumiko_events'))        AS indexes;
```

Dead rows and delete volume since the last statistics reset:

```sql
SELECT n_live_tup, n_dead_tup, n_tup_del, last_autovacuum, last_vacuum
FROM pg_stat_user_tables
WHERE relname = 'kumiko_events';
```

A high `n_tup_del` on a large table with few `n_live_tup` means a lot was deleted and the space
never went back to the operating system.

Events per aggregate type, to see what fills the table:

```sql
SELECT aggregate_type, count(*) AS events
FROM kumiko_events
GROUP BY aggregate_type
ORDER BY events DESC;
```

`escapeHatchUse` rows are the escape-hatch audit entries. The config key
With compliance-profiles mounted, each tenant's `auditLog.retention` (profile default; a tenant override can only
lengthen it, and cross-tenant audits also follow the target tenant) sets how long they are kept. `audit:config:escape-hatch-retention-days` (default 90 days) is only
the fallback for apps without compliance-profiles.

## 2. Reclaim the space

A plain `VACUUM` (autovacuum included) only frees space for reuse inside the table. The file does
not shrink. Two ways shrink it:

- `VACUUM (FULL) kumiko_events;` rewrites the table while holding an `ACCESS EXCLUSIVE` lock, so
  every read and write on the events waits. Run it only in a maintenance window with the API and
  worker processes stopped.
- `pg_repack` rebuilds the table online and holds a lock only briefly. It needs the extension
  installed and a primary key (or a unique not-null index) on the table.

Both rebuild the indexes as part of the rewrite. If only the indexes are bloated and you skip the
rewrite, rebuild them without blocking writes:

```sql
REINDEX TABLE CONCURRENTLY kumiko_events;
```

`VACUUM (FULL)`, `pg_repack` and `REINDEX` do not fire the append-only trigger on `kumiko_events`. A manual
`DELETE` or `TRUNCATE` of events, snapshots or archived streams does and fails; if one is truly needed,
run it in one transaction after `SELECT set_config('kumiko.es_maintenance', 'on', true)`, and prefer
`pruneEvents` (retention) because it keeps streams consistent.

Afterwards, run the queries from step 1 again and compare.

## 3. Limit growth

Kumiko does not partition `kumiko_events` and removes no events on its own; every event stays until a retention job prunes it. To keep the table from growing without bound:

- Archive streams that are closed for good with `archiveStream(db, { tenantId, aggregateId, aggregateType, archivedBy, reason })` from `event-store/archive.ts`. An archived stream rejects new appends and is left out of reads unless `includeArchived` is set.
- Prune old events in an app job with `pruneEvents(db, { aggregateTypes, olderThanDays, aggregateIds, dryRun, batchSize })` from `pipeline/event-retention.ts`. `aggregateTypes` is required; pass archived ids as `aggregateIds` to prune only closed streams, and run with `dryRun: true` first. It refuses with `ConsumerLagError` while a consumer's cursor is below the events it would delete.
- A projection rebuild after pruning sees only the remaining events, so prune only types whose read model does not need the pruned history.
- Pruning frees rows, not file space; reclaim it with step 2.
