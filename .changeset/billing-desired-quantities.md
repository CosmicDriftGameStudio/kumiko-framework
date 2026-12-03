---
"@cosmicdrift/kumiko-bundled-features": patch
---

An app with quantity prices names its target quantities and billing-foundation keeps the provider in line.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: desiredQuantities option sets and reconciles quantity positions
detail: createBillingFoundationFeature takes desiredQuantities(ctx) returning the target SubscriptionLineItem list of the tenant. A new job sets them on subscription-created and on a subscription-updated that moves the status to active or trialing from another one (sequential, retried), and a daily maintenance job (perTenant, own retries) compares them with the stored subscription, logs each difference as a warning and corrects it. A provider without setQuantities, billing not live or a price outside quantityPriceIds ends the run with applied false instead of failing. Equal quantities cause no provider call; without the option nothing changes.
-->
