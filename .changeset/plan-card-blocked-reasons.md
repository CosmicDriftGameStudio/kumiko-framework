---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A plan card can list why it is blocked, and the plan catalog fills the reasons from the tenant's stock caps.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Blocked reasons on plan cards, filled from the catalog's stock caps
detail: `PlanCard` takes `blockedReasons?: readonly string[]` (ready text): the card lists them and its button is disabled; a `ctaLink` renders as a disabled button with the link's label instead of a link, and the compact variant shows the reasons as a tooltip on that button. A `BillingPlanView` of the billing plans query takes the same optional `blockedReasons`, and the billing plans panel passes it on. `catalog.fit` (built with `defineBillingPlanFit({ capsForTier, stockCaps })`, the `StockCapSpec`s the app's write guards already use) fills it: a tier whose limit is below the rows the tenant already has lists "You use 5 apps, this plan allows 1." (the label is the translation of the spec's optional `label` key, else the field name), and `start-plan-checkout` and `switch-plan` answer 422 `plan_does_not_fit` for that tier. Without `fit` nothing changes.
-->
