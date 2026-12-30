---
"@cosmicdrift/kumiko-gaming-payment": patch
---

A purchase the store does not confirm, and a confirmation Google Play does not take, are logged at error level.

<!-- kumiko-changes
feature: gaming-payment
type: fix
title: A purchase the store does not confirm is logged as an error
detail: When the App Store or Google Play rejected a receipt, the server answered "refused" and logged nothing, so an alert on error lines never saw a player who may have paid. Such a refusal is now logged at error level with platform, product and reason, never with the token. A confirmation Google Play does not take was a warning and is an error now, because Google refunds an unconfirmed purchase after three days. Refunds, cancelled payments, lapsed subscriptions, test purchases and receipts of another account stay quiet.
-->
