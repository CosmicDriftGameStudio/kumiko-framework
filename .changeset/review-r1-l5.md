---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-guards": patch
---

The retention cleanup job now removes the search documents of the rows it hard-deletes, as the tenant destroy path already did; pass `searchAdapter` to `runRetentionCleanup` when you call it directly. The i18n key guard follows re-export chains of any depth and ends cycles, no longer follows `export * as ns` or the default export through `export *`. The MCP guide keeps the dev secrets across restarts.

<!-- kumiko-changes
feature: data-retention
type: fix
title: Retention hard deletes remove the search documents of the deleted rows
detail: runRetentionCleanup accepts searchAdapter and the cleanup job passes the app's search adapter, so a row hard-deleted by retention no longer stays searchable.
affects: runRetentionCleanup
migration: none
-->
