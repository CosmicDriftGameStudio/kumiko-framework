---
"@cosmicdrift/kumiko-framework": minor
---

`r.step.unsafeProjectionUpsert` refuses a row of another tenant, like `unsafeProjectionDelete` does.

<!-- kumiko-changes
feature: framework
type: breaking
title: unsafeProjectionUpsert no longer writes rows of another tenant
detail: A pipeline handler that builds the row from its payload could write a `tenantId` other than the caller's. Without row-level security the row was stored. The step now throws `AccessDeniedError` unless the connection runs in system mode.
affects: unsafeProjectionUpsert
migration: Set `tenantId` in the row to the tenant of the caller. A handler that writes across tenants on purpose needs a system-mode connection.
-->
