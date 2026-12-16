---
"@cosmicdrift/kumiko-bundled-features": patch
---

create-checkout-session adds automatic tax and the trial end only when the provider and the price belong to the billing catalog. Before, any other provider could be asked for catalog terms it does not support.

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Catalog subscription terms apply only to catalog plans of catalog providers
detail: create-checkout-session adds automatic tax and the trial end only when the provider and the price belong to the billing catalog. Before, any other provider could be asked for catalog terms it does not support.
affects: create-checkout-session
migration: none
-->
