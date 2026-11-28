---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A plan card can list why it is blocked.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Blocked reasons on plan cards
detail: `PlanCard` takes `blockedReasons?: readonly string[]` (ready text): the card lists them and its button is disabled; a `ctaLink` renders as a disabled button with the link's label instead of a link, and the compact variant shows the reasons as a tooltip on that button. A `BillingPlanView` of the billing plans query takes the same optional `blockedReasons`, and the billing plans panel passes it on. Without the field nothing changes. The renderer only mirrors the rule: the checkout and switch handlers have to refuse a blocked plan themselves.
-->
