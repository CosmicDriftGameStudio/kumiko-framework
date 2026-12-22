---
"@cosmicdrift/kumiko-bundled-features": patch
---

Delivery log: a provider report that arrives while the send job writes no longer leaves the attempt "queued" or "sent", and a confirmed delivery stays confirmed. A failed send is retried after 3 seconds first (7 retries over about six minutes) instead of after one minute, and collected mails queue behind single mails. The reason of a delivery hold is now stored encrypted under a key of its own, which the deletion of the held tenant erases; earlier holds stay readable, and their clear-text reason outlives a tenant deletion. Webhooks for `delivery-hold` no longer carry `reason`. Forgetting a person removes their id from holds and address blocks. Stops of withdrawn notifications are pruned after 90 days.

<!-- kumiko-changes
feature: delivery
type: fix
title: Delivery log stays correct when a provider report arrives early
detail: An early report no longer leaves an attempt queued or sent, and a confirmed delivery stays confirmed. A failed send is retried after seconds first. The reason of a delivery hold is stored encrypted and no longer part of `delivery-hold` webhooks.
migration: Webhook receivers that read `reason` of a `delivery-hold` get it from `delivery:query:holds` instead.
-->
