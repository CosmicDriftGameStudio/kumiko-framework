---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-testing": patch
---

Recorded API examples keep the order and distance of timestamps, and passwords, parameters and token-like path parts of addresses are redacted. `recordApiExample` and `recordWebhookExample` take `knownIds`: records named there keep the same placeholder ID in every file of one test.

Local addresses in a recording are replaced by `baseUrl`, and instants named in `fixedInstants` stay as the test chose them.

<!-- kumiko-changes
feature: framework
type: improvement
title: Recorded API examples keep the order of timestamps and hide local addresses
detail: recordApiExample and recordWebhookExample take knownIds, baseUrl and fixedInstants.
-->
