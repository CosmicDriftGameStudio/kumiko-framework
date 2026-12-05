---
"@cosmicdrift/kumiko-bundled-features": patch
---

`requireChargeConsent` gives an app the consumer consent for an extra charge that is not a checkout, such as raising the quantity of a running subscription.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: requireChargeConsent for charges outside a checkout
detail: Exported from billing-foundation. An app write handler calls `requireChargeConsent(ctx, consent, { tier, priceId, providerName, orderItem })` before the provider call; amount, currency and interval come from the provider's live price, an unknown price gives 422; it throws the checkout's 422 errors (consent_required, consent_text_outdated, terms_unavailable), records the checkout-consent-recorded event in the handler's transaction and the § 312f confirmation mail follows through the new `confirm-on-charge-consent` job. The consumerProtection options come from the mounted billing-foundation, the app does not pass them again. `CheckoutConsentDialog` accepts an `onOrder` answer without url plus `onOrdered`, so it works for a charge without redirect.
-->
