---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

`r.multiStreamProjection` accepts an explicit `crossTenant: { targetTenant, reason }` grant: the projection processes the events of all tenants and writes into exactly one target tenant. The reason is validated at boot like an escape-hatch reason, foreign events are counted in the escape-hatch metric and audited as `cross-tenant-read`, and the transfer rule accepts such a projection on a transferable entity when it applies `system:aggregate.transferred`.

Handlers can ask how far a multi-stream projection has processed with `ctx.dispatch.projectionProgress(name)`: it returns the timestamp of the newest fully processed event and `caughtUp` (the cursor is on the newest event and no id gap is open, so a quiet night still counts as complete), or `null`, without `systemDb` or `unsafeRaw`. It is allowed only for the target tenant of a `crossTenant` projection or from an `r.systemScope()` handler, because the cursor is global; any other caller gets an error.

<!-- kumiko-changes
feature: framework
type: improvement
title: Multi-stream projections can span tenants with an explicit grant
detail: `crossTenant: { targetTenant, reason }` on `r.multiStreamProjection` runs the apply in the target tenant's scope for events of every tenant; it is measured and audited like cross-tenant reads, and a projection without it behaves unchanged.
migration: None.
-->
