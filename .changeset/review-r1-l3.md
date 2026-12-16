---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

New boot rules turn configurations that used to boot into boot errors: `nav/collapsible-not-top-level` (collapsible with a parent: remove collapsible or parent), `timeline/filter-option-value-invalid`, an above-tabs stepList without `layout.mode "tabs"`, and a navigate or metric tab pointing at an above-tabs stepList. Native behavior changes: only an action with `id: "delete"` counts as delete, a primary action no longer becomes the plus button, and a single declared workspace now filters the nav. `ctx.tenants.config` reports every key read as a cross-tenant read, not only the first. `unsafeProjectionDelete` in tenant mode refuses a where clause with a foreign tenantId (AccessDeniedError). `schema-cli generate` and `validate` warn about event schemas that cannot be fingerprinted, and a malformed `eventSchemas` entry in a snapshot is rejected. The cross-tenant read metric of a multi-stream projection is counted after the apply succeeded.

<!-- kumiko-changes
feature: framework
type: improvement
title: New boot rules and stricter checks, with their fixes
detail: Boot errors now name nav/collapsible-not-top-level (remove collapsible or parent), timeline/filter-option-value-invalid (use a declared option value) and the above-tabs stepList rules (set layout.mode "tabs" and do not point a navigate or metric tab at it). Only id "delete" counts as delete action, the primary action no longer becomes the plus button, and one declared workspace filters the nav. unsafeProjectionDelete in tenant mode throws AccessDeniedError for a foreign tenantId. Schema-cli warns about event schemas it cannot fingerprint.
affects: all
migration: none
-->
