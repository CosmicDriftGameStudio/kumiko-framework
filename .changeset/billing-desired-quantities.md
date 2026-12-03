---
"@cosmicdrift/kumiko-bundled-features": patch
---

An app with quantity prices names its target quantities and billing-foundation keeps the provider in line.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: desiredQuantities option sets and reconciles quantity positions
detail: createBillingFoundationFeature takes desiredQuantities(ctx) returning the target SubscriptionLineItem list of the tenant. A new job sets them on subscription-created and on a subscription-updated that moves the status from one that does not allow changes to one that does (sequential, retried), and the daily sync-subscriptions job compares them with the stored subscription after the status sync, logs each difference as a warning and corrects it. Equal quantities cause no provider call; without the option nothing changes. tier-engine exports TIER_ASSIGNMENT_CREATED_EVENT_QN and TIER_ASSIGNMENT_UPDATED_EVENT_QN for app jobs.
-->
