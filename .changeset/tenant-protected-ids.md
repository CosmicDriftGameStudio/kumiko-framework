---
"@cosmicdrift/kumiko-bundled-features": patch
---

createTenantFeature takes protectedTenantIds.

<!-- kumiko-changes
feature: tenant
type: improvement
title: Tenants can be protected from rename and disable
detail: createTenantFeature({ protectedTenantIds }) makes tenant:write:update, the entity-convention tenant:write:tenant:update behind the generated tenant edit screen, and tenant:write:disable reject the listed tenants with tenant_protected before any write; enable stays open. A TenantAdmin of another tenant still gets tenant_not_found for a protected id, so the guard reveals nothing about which tenants exist.
-->
