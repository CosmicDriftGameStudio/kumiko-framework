---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-server-runtime": patch
---

Event-store write path, rebuild and boot hardening.

<!-- kumiko-changes
feature: event-store
type: fix
title: Delete events record hard or soft, executor rejects foreign tenant ids and unknown keys, update events no longer carry old secret values
detail: A deleted event now carries `hard`, so a rebuild removes a hard-deleted row even if the entity later gains softDelete (events without the flag keep using the current setting). The executor rejects a tenantId in create or update payloads that is not the stream tenant for non-system users, rejects a changed id, and drops payload keys that are neither fields nor columns. The `previous` of update and restore events leaves out encrypted and secret fields. Rebuilds abort on a KMS outage instead of quarantining the event, set statement_timeout 0 for multi-stream rebuilds, count quarantined events in kumiko_projection_rebuild_events_skipped_total and log them. runProdApp and the worker refuse to boot while kumiko_pending_rebuilds has open entries. Seed runners keep the marker in the same transaction as the seed on the sibling pool; the migration table and the pending-rebuild table are created under a lock.
-->

<!-- kumiko-changes
feature: cli
type: breaking
title: kumiko events prune defaults to a dry run
detail: `kumiko events prune` no longer deletes unless `--apply` is given; `--dry-run` stays accepted and restates the default. The production bundle's events command also accepts `--aggregate-types a,b` and `--dry-run`. `schema generate` warns when an entity loses softDelete, because a rebuild then turns old soft deletes into hard deletes.
migration: Add `--apply` to every scripted `kumiko events prune` call that is meant to delete.
affects: kumiko events prune
-->
