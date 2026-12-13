---
"@cosmicdrift/kumiko-bundled-features": patch
---

lifecycle-mails can announce a change to every existing customer.

<!-- kumiko-changes
feature: lifecycle-mails
type: improvement
title: announcements reach the owners of every existing tenant once
detail: The new option `announcements` sends one mail per owner within a date window (`sendFrom`, `sendUntil`), for contract and service notices such as a new sub-processor. Tenants created after `sendFrom` get nothing. The mail goes out with critical priority, so preferences and unsubscribes do not hold it back; a type with `requiresOptIn` is rejected at boot. `stopWhen` and `startDate` only apply to the series.
-->
