---
"@cosmicdrift/kumiko-bundled-features": patch
---

billing-foundation exports `cancelSubscriptionForTenant` so a platform app can end another tenant's provider subscription from a system-scope handler, without the termination flow.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: cancelSubscriptionForTenant ends a tenant's provider subscription without the termination flow
detail: cancelSubscriptionForTenant(ctx, { tenantId, when }) cancels the tenant's subscription at its provider ("immediately" or "period-end") for a platform app that moves an account to a plan without provider billing. A foreign tenantId needs a handler with r.systemScope(). It records no contract-termination-requested event and sends no confirmation or mail; no subscription or an already canceled one returns { cancelled: false, reason }, a provider without cancelSubscription throws cancel_subscription_not_supported. The local state follows the provider webhook.
-->
