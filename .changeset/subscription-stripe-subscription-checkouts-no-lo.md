---
"@cosmicdrift/kumiko-bundled-features": patch
---

Subscription checkouts no longer fail at Stripe

submit_type is only sent in payment mode. Stripe rejects it for subscriptions, so every subscription checkout failed with an internal error.

<!-- kumiko-changes
feature: subscription-stripe
type: fix
title: Subscription checkouts no longer fail at Stripe
-->
