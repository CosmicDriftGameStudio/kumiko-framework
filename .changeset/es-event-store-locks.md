---
"@cosmicdrift/kumiko-framework": minor
---

The event-store tables are write-locked like entity tables, the raw `append`, `archiveStream` and `transferAggregateStreams` are lint-restricted, and feature code can no longer append `kumiko:system:*` events.

<!-- kumiko-changes
feature: framework
type: breaking
title: kumiko_events, kumiko_snapshots and kumiko_archived_streams refuse writes from application runners
detail: eventsTable, snapshotsTable and archivedStreamsTable are executor-managed, so insertOne, updateMany, deleteMany and the other free writers throw AccessDeniedError unless the runner holds the framework write capability. A second table object with the same physical name as a managed table is refused too. unsafeProjectionUpsert and unsafeProjectionDelete reject r.entity tables and kumiko_* tables at run time, and unsafeProjectionDelete adds the ctx.db tenantId to a where that has none. The boot allowlist check now knows entity tables with a backingTable.
migration: Read access is unchanged. Remove direct writes to the three tables; seed test events with append() instead.
affects: eventsTable, snapshotsTable, archivedStreamsTable, unsafeProjectionUpsert, unsafeProjectionDelete
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Application code cannot call the raw append, archiveStream and transferAggregateStreams
detail: The new Biome plugin restricted-event-store-appenders reports a direct call of append, archiveStream or transferAggregateStreams outside the framework and the allowlisted bundled-feature files. Tests are excluded. ctx.events.append and ctx.events.unsafeAppend (and the multi-stream apply context) reject every kumiko:system:* type when a feature is the caller, and the search consumer ignores an aggregate.transferred marker whose tenant is not its destinationTenantId.
migration: Use ctx.events.append or a write handler. A consumer that needs the raw primitive needs an entry in the plugin includes of its own biome config.
affects: restricted-event-store-appenders, append, archiveStream, transferAggregateStreams
-->

<!-- kumiko-changes
feature: framework
type: fix
title: Snapshots are keyed per tenant, and a rebuild with thousands of skipped events keeps its dead letters
detail: The primary key of kumiko_snapshots is (tenant_id, aggregate_id, version), so a snapshot of one tenant no longer overwrites or blocks the snapshot of another tenant with the same aggregate id; createSnapshotsTable heals existing installs on boot. Rebuild dead letters are written in blocks of 1000 rows, so a quarantine rebuild with more than about 8,000 skipped events no longer fails at the end.
-->
