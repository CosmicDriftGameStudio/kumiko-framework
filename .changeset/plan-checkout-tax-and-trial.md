---
"@cosmicdrift/kumiko-bundled-features": patch
---

Plan checkout can compute tax at the provider and defers the first charge to the end of a running app trial.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Plan checkout supports provider-computed tax and a trial-aware first charge
detail: `BillingPlanCatalog` takes `automaticTax: true` (catalog prices are net; `start-plan-checkout` lets the provider compute tax and collect the buyer's tax id) and `trialEndsAtEpochMs(db, tenantId)` (end of the tenant's running app trial). A buyer who books a plan while the trial runs is first charged when the trial ends; an end in the past or `null` means a normal purchase. Providers declare `supportsTrialEnd`; `subscription-stripe` passes the end as `trial_end` in whole seconds, rounded up and raised to 48 hours plus 5 minutes ahead when it is nearer, because Stripe rejects less. A provider without support answers 422 `trial_end_not_supported` (or `automatic_tax_not_supported`), and `trial_end_needs_subscription_mode` rejects it in mode `payment`. `create-checkout-session` sells a catalog plan on the same terms: it always applies the catalog's tax rule and trial end, and its payload cannot change them.
migration: None. Apps that set neither catalog field behave as before.
-->
