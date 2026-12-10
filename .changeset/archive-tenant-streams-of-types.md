---
"@cosmicdrift/kumiko-bundled-features": patch
---

`archiveTenantStreamsOfTypes` archives event streams that have no entity row when a tenant is destroyed.

<!-- kumiko-changes
feature: tenant-lifecycle
type: improvement
title: archiveTenantStreamsOfTypes archives tenant streams without an entity row
detail: Tenant-data destroy hooks for event-only aggregates (for example export logs) can call archiveTenantStreamsOfTypes(ctx, aggregateTypes, escapeHatchReason) instead of the raw archiveStream, which app code may no longer import. It reads the stream ids of the destroyed tenant per aggregate type from the event log, archives each stream and returns the ids; a rerun is harmless.
-->
