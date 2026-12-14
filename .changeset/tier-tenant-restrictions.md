---
"@cosmicdrift/kumiko-bundled-features": minor
---

A tier can be bound to specific tenants.

<!-- kumiko-changes
feature: tier-engine
type: improvement
title: `tierTenantRestrictions` binds a tier to specific tenants
detail: `createTierEngineFeature({ tierTenantRestrictions: { operator: [houseTenantId] } })` refuses that tier for every other tenant with 422 `tier_not_allowed_for_tenant`, in `set-tenant-tier` and in tier-assignment create and update (the path of the billing sync) alike. Without the option nothing changes. Restricting a tier outside `tierMap` or the `defaultTier` fails at boot.
-->
