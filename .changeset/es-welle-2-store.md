---
"@cosmicdrift/kumiko-framework": minor
---

Store tables must not use the framework `kumiko_` prefix, import aliases no longer hide the raw event-store primitives from lint, and snapshots, retention and tenant transfer behave stricter.

<!-- kumiko-changes
feature: framework
type: breaking
title: The kumiko_ table prefix is reserved for framework tables, and ctx.events.snapshot validates its input
detail: defineUnmanagedTable and r.storeTable metas derived through deriveEntityTableMeta refuse names starting with kumiko_ and _kumiko_migrations. ctx.events.snapshot throws when the version is not an existing version of the stream or the aggregateType differs from the stream's. unsafeProjectionUpsert throws when the table has a tenantId column and tenantId is not part of the conflict key on. transferAggregateStreams refuses an aggregate id that also carries events of another aggregate type.
migration: Rename store tables to store_<name>. Add "tenantId" to the on list of unsafeProjectionUpsert steps (the table needs a matching unique index). Snapshot only versions that exist on the stream.
affects: defineUnmanagedTable, r.storeTable, ctx.events.snapshot, unsafeProjectionUpsert, transferAggregateStreams
-->

<!-- kumiko-changes
feature: framework
type: fix
title: pruneEvents also removes snapshots and archive markers of the deleted streams, and a failed automatic snapshot no longer aborts the handler transaction
detail: Snapshots (aggregate state, possibly PII) and archived-stream markers of every pruned stream are deleted in the same transaction as its events. The automatic snapshot of loadAggregateWithSnapshot runs in a savepoint. An EventVersionAheadError during consumer delivery counts as transient, so a consumer on an old pod waits for the rollout instead of being dead-lettered. An append re-checks the archive marker after the insert, so an archive that commits between the first check and the insert rolls the append back; an archive that commits after the re-check still gets through, as append and archiveStream share no lock.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Lint covers aliased imports of the raw event-store primitives, seed folders, and getUnscopedStreamMaxVersionForSeed
detail: restricted-event-store-appenders and admin-api now report the import or re-export of append, archiveStream, transferAggregateStreams, appendRaw and appendRawBatch, so import { append as x } cannot hide the call. es-literal-writes also applies to seeds folders outside src. restricted-event-store-symbols lists getUnscopedStreamMaxVersionForSeed. ctx.dispatch.write in a post-commit context logs a warning because such a write has no retry.
migration: Move raw primitive imports out of application code, or allowlist the file in the biome config.
affects: archiveStream, appendRaw, appendRawBatch, transferAggregateStreams, getUnscopedStreamMaxVersionForSeed
-->

- Payload scrub and PII backfill now blank the payload copy in the dead letters (`kumiko_rebuild_dead_letters`, `kumiko_upcaster_dead_letters`) of the affected aggregates; the quarantine row stays.
- Dead-letter tables are created under the migration advisory lock.
- `kumiko project dead-letters [<projection>]` lists quarantined events; `kumiko project dead-letters replay <id>` re-applies one (`replayRebuildDeadLetter`) and removes the entry on success. It refuses when the projection applied later events of the same aggregate, unless `--force` is given.
