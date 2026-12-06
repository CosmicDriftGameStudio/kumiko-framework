---
"@cosmicdrift/kumiko-framework": patch
---

Signature extra routes now receive `rawUrl` (the request URL with the query as sent) in `verify()`, since providers sign the query exactly as it arrives. Additive.

<!-- kumiko-changes
feature: framework
type: improvement
title: Signature routes get the raw request URL in verify()
detail: verify() now receives rawUrl, so a route can check a provider signature over the query string exactly as it was sent.
-->
