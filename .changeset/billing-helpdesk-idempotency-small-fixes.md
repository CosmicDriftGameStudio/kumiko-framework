---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A closed cancellation receipt stays closed, the plan gate names the number of months, and an idempotency guard without its own ttl uses the documented time.

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Cancellation receipt and plan gate interval are shown correctly
detail: Reopening the cancel dialog no longer shows the old receipt, and PlanGate prints the interval count for prices billed every several months. createIdempotencyGuard without ttlSeconds keeps results for IDEMPOTENCY_TTL_SECONDS (60) instead of 300.
-->
