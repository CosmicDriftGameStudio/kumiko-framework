---
"@cosmicdrift/kumiko-testing": patch
---

Recorded API examples keep the order and distance of timestamps, and passwords, parameters and token-like path parts of addresses are redacted. `recordApiExample` and `recordWebhookExample` take `knownIds`: records named there keep the same placeholder ID in every file of one test.
