---
"@cosmicdrift/kumiko-bundled-features": minor
---

A subscription can carry several positions (plan plus seats or add-ons). The projection and `SubscriptionView` expose `items`, the Stripe webhook and sync job write every item, `setSubscriptionQuantities` sets target quantities with proration, checkout accepts `lineItems` and `automaticTax`, and a plan switch swaps only the plan position (a Stripe subscription with several positions is rejected with `planSwitchWithQuantities` instead, since the portal flow cannot swap one of several). `setSubscriptionQuantities` takes an optional `tenantId` for a system-scoped handler, and `billing.stripe.quantityPriceIds` passes through the boot option. Breaking for consumers only through the new `items` column on `read_subscriptions`: generate and apply a drizzle migration (`items jsonb` with an empty-array default); old rows read as no positions until the next webhook or sync.

<!-- kumiko-changes
feature: billing-foundation
type: breaking
title: Subscriptions carry several positions with settable quantities
detail: read_subscriptions gains an items column (run the consumer drizzle migration). subscription-stripe takes quantityPriceIds, setSubscriptionQuantities(ctx, { quantities }) adds, changes or removes positions with create_prorations, create-checkout-session accepts lineItems and automaticTax, and switch-plan swaps only the plan position; Mollie and Paddle stay single-position.
migration: Generate and apply a drizzle migration in the consumer app (items jsonb with an empty-array default); old rows read as no positions until the next webhook or sync.
affects: read_subscriptions, SubscriptionView, subscription-stripe
-->
