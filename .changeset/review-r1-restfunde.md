---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Retention keeps going when the search index or key store fails for one row: that row stays for the next run and the entity reports `hard_delete_failed`. Personal access token scopes named like an inherited object member (`constructor:read`) are refused as unknown. Job lists signal only real changes, and the stale-run sweep and job retention now signal the tenants whose run and failure lists lost rows. SSE rows are measured in UTF-8 bytes against the 16 KB cap. The re-key error text no longer says an expired token cannot be re-keyed.

<!-- kumiko-changes
feature: data-retention
type: fix
title: Retention hard delete survives a failing search index or key store
detail: A row whose search document or key cannot be removed is rolled back, logged and left for the next run; the result lists the entity with the skip reason hard_delete_failed instead of the whole tenant run aborting.
-->
