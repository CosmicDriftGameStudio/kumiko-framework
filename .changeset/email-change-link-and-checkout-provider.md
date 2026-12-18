---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

An email-change link survives a failed confirmation (write error, version conflict, exception) and a dropped connection on the confirm page offers another attempt; create-checkout-session refuses a catalog plan through a provider the catalog does not sell with.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Email-change link is given back after a failed confirmation
detail: The pending address change is put back for the rest of its lifetime when the confirmation fails for a reason that is not the link's fault; a newer request and a credential change in between keep it dead. confirmEmailChange reports `retryable` for network errors, rate limits and server errors, and the confirm page then offers "Try again" (new keys auth.confirmEmailChange.retry, retryTitle, retryBody in all locales). create-checkout-session now answers unknown_price for a subscription with a catalog when providerName is not one of the catalog's providers; the catalog's tax and trial terms can no longer be skipped by naming another provider.
-->
