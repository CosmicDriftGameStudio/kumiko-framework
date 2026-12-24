---
"@cosmicdrift/kumiko-framework": minor
---

The app refuses to start when an entity has `systemStream: true` without `tenancy: "global"`.

<!-- kumiko-changes
feature: framework
type: breaking
affects: systemStream, tenancy, entity/system-stream-without-global
title: systemStream without tenancy global is refused at start
detail: Such an entity started fine, but with row-level security on (the default) every write by a tenant failed with a 500. The boot check `entity/system-stream-without-global` now names the feature and the entity.
migration: Declare `tenancy: "global"` on the entity and `r.systemScope()` in its feature, or remove `systemStream` when the rows belong to a tenant.
-->
