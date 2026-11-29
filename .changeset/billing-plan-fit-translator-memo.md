---
"@cosmicdrift/kumiko-bundled-features": patch
---

Billing plan-fit builds the declared translator once per registry instead of on every call.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Plan-fit checks reuse one translator per registry
detail: The plans query, start-plan-checkout and switch-plan rebuilt the declared-translation index on every call. The registry is immutable after boot, so it is now collected once per registry and shared.
-->
