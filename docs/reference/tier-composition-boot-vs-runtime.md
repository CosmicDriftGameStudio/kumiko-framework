---
status: reference
verified: 2026-08-01
evidence: "kumiko-framework#1630; kumiko-studio#154/1 → PR #162"
---

# Tier composition: boot-time vs. runtime half

`composeApp` (tier-engine) is the BOOT-TIME half of tier composition — which
features get mounted at all. The RUNTIME half, which features a given tenant
may see out of everything mounted, is `createTierEngineFeature`'s
`resolver(tenantId) => ReadonlySet<string>`. Both read the same `tierMap` at
opposite ends.

`composeApp` currently has no production callers, and that is not rot. Apps
use the resolver today; nobody composes per-tenant feature sets at boot yet,
so an app that only needs caps merges them locally rather than constructing a
featureRegistry it has no other use for (kumiko-studio's
`resolvePlatformCaps` — a deliberate, typed copy of `composeApp`'s cap-merge
step, not a workaround).

Whether the boot-time half ever gets a caller is a product question:
kumiko-studio's BYO pivot differentiates tiers by caps, not by feature set.
Delete `composeApp` only once no app plans to differentiate by feature set —
the engine itself is app-agnostic.

## Binding a tier to tenants

`createTierEngineFeature({ tierTenantRestrictions: { operator: [houseTenantId] } })` lets only the listed tenants hold that tier. `set-tenant-tier` and the tier-assignment create/update handlers (the billing sync path) refuse any other tenant with 422 `tier_not_allowed_for_tenant`. An assignment that already exists for another tenant (stored before the binding) resolves to the default tier's features and is logged once per tenant and tier. The billing sync reports a refused write as a kept grant, not as a failed webhook. An app-owned `createTierResolver` and `createCapOverviewFeature` are built outside the tier-engine, so give them the same map (`tierTenantRestrictions`, and `tierBinding: { restrictions, defaultTier }` for the cap overview); otherwise limits, options and the cap overview still read the stored tier. Keys must be in `tierMap` and must not be the `defaultTier` or the `trial.tier`; the trial hands its features to every new tenant, so a bound tier cannot be one.
