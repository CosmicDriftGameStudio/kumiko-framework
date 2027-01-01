---
"@cosmicdrift/kumiko-gaming-payment": patch
---

One credit message per purchase, and no false alarm when a consumable was confirmed in parallel.

<!-- kumiko-changes
feature: gaming-payment
type: fix
title: One credit message per purchase, no false confirmation errors
detail: `onUnattendedPurchase` reports `credited` once per account and purchase token. A consume that Google rejects because a parallel redeem already consumed the purchase counts as settled and logs no error.
-->
