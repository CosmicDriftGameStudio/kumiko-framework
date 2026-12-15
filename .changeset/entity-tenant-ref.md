---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`createEntity({ tenantRef: "<field>" })` covers event-sourced rows that one tenant keeps about another. Destroying the referenced tenant forgets each such row as its owning tenant, soft-deleted rows included, and erases the record key of the row's personal fields, so the old events stop being readable too. Every field on such an entity is `personal: false` (without anonymize) or `personal: { of: "id" }`; `tenantRef` names an unencrypted text or reference field; file fields and `retention.strategy: "blockDelete"` are refused. Otherwise boot fails with a fix text. A row the owner's retention (tenant override or preset) may still hold stays: only a row whose retention date is provably older than keepFor is deleted, a missing date or reference column keeps it, and such a row stays readable, no later run forgets it. The stage is idempotent and resumes before its deadline.

<!-- kumiko-changes
feature: tenant-lifecycle
type: improvement
title: Tenant destruction forgets entity rows that reference the tenant
detail: Declare `tenantRef` on an entity whose rows are kept under another tenant but are about the destroyed one; the rows are forgotten and their record keys erased, history included. A row the owner's retention may still hold stays.
migration: None. Entities that carry self-, tenant- or user-keyed personal fields, file fields or an own blockDelete must change them to `personal: { of: "id" }` or `personal: false`, move the files out, or drop the blockDelete before they can declare `tenantRef`.
-->

<!-- kumiko-changes
feature: data-retention
type: improvement
title: A hardDelete also clears the snapshots of the row
detail: When the retention cleanup hard-deletes a row with record-keyed personal fields, it now also deletes the snapshots that reach the erased subject when a KMS is configured. Tenant destruction through `tenantRef` uses the same path and additionally purges the search documents.
migration: None.
-->
