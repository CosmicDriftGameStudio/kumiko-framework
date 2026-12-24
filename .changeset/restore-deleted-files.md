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
type: improvement
title: Removed files of a record can be listed, viewed, restored or deleted for good
detail: |
  New on the files feature: query files:query:deleted-files, writes files:write:restore-file and
  files:write:purge-file (TenantAdmin/Admin, with a reason, records files:event:file-purged) and
  GET /files/:id/deleted.
  Below every file field of a saved record, web and app now show the removed files with view,
  restore and permanent delete. Entries carry the names of who uploaded and removed the file
  (the user feature exports resolveUserDisplayNames), and the audit log labels the purge event.
  A removed file stays in the trash, with its bytes, as long as the record it belongs to has to be
  kept under a blockDelete retention; an admin can still delete it for good. The audit log detail of
  a purge names the record and the reason, and tells the file by size, upload and removal (people and
  times, never its name): files:event:file-purged carries size, uploadedAt, uploadedBy, removedAt and
  removedBy.
  When a save takes a file id out of the record, the fileRef's fieldName now first moves to the field
  it was removed from (a fileRef.updated event), so a restore never lands in the upload field.
  An app's accessGuard that denies `delete` also removes the permanent delete of a removed file.
  The purge reason is stored under the tenant's key; the audit log shows event payload fields
  declared `personal: "tenant"` in clear text to readers of that tenant.
  DialogProps gains confirmDisabled, LinkProps gains opensFile.
migration: |
  none
-->
