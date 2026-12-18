---
"@cosmicdrift/kumiko-framework": patch
---

A token session dispatched without a request store can no longer read a projection across tenants and no longer gets raw database access back through a hook's own `unsafeRaw` grant.

<!-- kumiko-changes
feature: framework
type: fix
title: Token sessions stay tenant-bound for projection reads and hook raw access
detail: The cross-tenant projection read and the hook raw-access grant now decide on the dispatching user's personal access token, like the identity-switch gates, not only on the request marker. Calls over HTTP behave as before.
-->
