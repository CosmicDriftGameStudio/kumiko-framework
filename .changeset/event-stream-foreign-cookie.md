---
"@cosmicdrift/kumiko-framework": patch
---

GET /api/sse ignores a session cookie from an address outside auth.allowedOrigins when the server also serves visitors.

<!-- kumiko-changes
feature: framework
type: fix
title: The event stream ignores a session cookie on a foreign address
detail: With auth.allowedOrigins and anonymousAccess, GET /api/sse on an address outside the list (by Origin, else by Host) runs as anonymous, like a POST from there already does.
-->
