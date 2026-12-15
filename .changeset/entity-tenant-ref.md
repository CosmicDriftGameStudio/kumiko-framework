---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`createEntity({ tenantRef: "<field>" })` covers event-sourced rows that one tenant keeps about another. Destroying the referenced tenant forgets each such row as its owning tenant, soft-deleted rows included, and erases the keys of the row's personal fields, so the old events stop being readable too. Personal fields on such an entity must be `personal: "self"` or `{ of: "id" }`, and `tenantRef` must name a text or reference field, otherwise boot fails with a fix text. A row inside its owner's `blockDelete` keepFor stays untouched. The stage is idempotent and resumes before its deadline.

<!-- kumiko-changes
feature: tenant-lifecycle
type: improvement
title: Tenant destruction forgets entity rows that reference the tenant
detail: Declare `tenantRef` on an entity whose rows are kept under another tenant but are about the destroyed one; the rows are forgotten and their record keys erased, history included. Rows still inside the owner's blockDelete keepFor stay.
migration: None. Entities that carry tenant- or user-keyed personal fields must switch them to `personal: { of: "id" }` before they can declare `tenantRef`.
-->
