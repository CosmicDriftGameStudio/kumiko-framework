---
"@cosmicdrift/kumiko-bundled-features": patch
---

A tier can be bound to specific tenants.

<!-- kumiko-changes
feature: tier-engine
type: improvement
title: `tierTenantRestrictions` binds a tier to specific tenants
detail: `createTierEngineFeature({ tierTenantRestrictions: { operator: [houseTenantId] } })` refuses that tier for every other tenant with 422 `tier_not_allowed_for_tenant`, in `set-tenant-tier` and in tier-assignment create and update (the path of the billing sync) alike. Without the option nothing changes. The billing sync treats that refusal like a kept manual grant: no webhook failure, a warning in the log. An assignment stored before the binding resolves to the default tier's features and is logged once per tenant. Restricting a tier outside `tierMap`, the `defaultTier` or the `trial.tier` fails at boot.
-->
