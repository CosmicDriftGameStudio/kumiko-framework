---
"@cosmicdrift/kumiko-bundled-features": patch
---

Billing: the charge consent dialog clears both consent boxes after a successful charge without redirect; the quantity reconcile answers `invalid_desired_quantities` for fractional, negative or duplicate quantities instead of failing the job; `cancelSubscriptionForTenant` treats a stale `incomplete` subscription as already canceled and turns a provider failure into 422 `provider_cancel_failed`; checkout with more `lineItems` than fit next to the plan position answers 422 `too_many_line_items`.
