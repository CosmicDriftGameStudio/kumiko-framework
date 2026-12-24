---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

<!-- kumiko-changes
feature: files
type: feature
title: Removed files of a record can be listed, viewed, restored or deleted for good
detail: |
  New on the files feature: query files:query:deleted-files, writes files:write:restore-file and
  files:write:purge-file (TenantAdmin/Admin, with a reason, records files:event:file-purged) and
  GET /files/:id/deleted.
  Below every file field of a saved record, web and app now show the removed files with view,
  restore and permanent delete. Entries carry the names of who uploaded and removed the file
  (the user feature exports resolveUserDisplayNames), and the audit log labels the purge event.
  DialogProps gains confirmDisabled, LinkProps gains opensFile.
migration: |
  none
-->
