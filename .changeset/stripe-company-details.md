---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

Stripe checkouts can require company name and full billing address.

<!-- kumiko-changes
feature: subscription-stripe
type: improvement
title: Stripe checkout can require company name and full billing address
detail: `createSubscriptionStripeFeature({ requireCompanyDetails: true })`, also available as `billing.stripe.requireCompanyDetails` in the boot options, makes company name and full billing address mandatory in every checkout, so each invoice carries both. Meant for apps that sell to businesses only. Default false.
migration: None.
-->
