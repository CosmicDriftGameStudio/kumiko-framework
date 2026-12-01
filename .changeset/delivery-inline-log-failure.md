---
"@cosmicdrift/kumiko-bundled-features": patch
---

notify keeps the idempotency key when the attempt log write fails after an inline send.

<!-- kumiko-changes
feature: delivery
type: fix
title: A sent inline mail keeps its idempotency key when the attempt log fails
detail: If the delivery attempt row cannot be written after an inline channel sent, the send is recorded under the idempotency key anyway, so a retry no longer sends the message twice.
-->
