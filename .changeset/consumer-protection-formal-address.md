---
"@cosmicdrift/kumiko-bundled-features": patch
---

billing-foundation can address German customers formally. `consumerProtection.addressForm: "formal"` and `createContractTerminationRoutes({ addressForm: "formal" })` switch the termination pages, receipt mail, contract confirmation mail and consent submit messages to "Sie". The default `"informal"` keeps the current wording.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Formal German address for consumer-protection texts
detail: New option addressForm ("informal" default, "formal") on consumerProtection and createContractTerminationRoutes; formal switches the German termination pages, receipt mail, contract confirmation mail and consent submit messages to "Sie". English and operator mails are unchanged.
-->
