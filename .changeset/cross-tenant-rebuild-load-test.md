---
"@cosmicdrift/kumiko-framework": patch
---

An integration test proves that a cross-tenant projection loads aggregate streams the same way live and on rebuild.

<!-- kumiko-changes
feature: framework
type: fix
title: Live and rebuild parity test for loadAggregate in cross-tenant projections
detail: Test-only. A multi-stream projection with `crossTenant` loads streams of the source tenant, the system tenant, a foreign tenant and the target tenant, and both paths return the same events.
-->
