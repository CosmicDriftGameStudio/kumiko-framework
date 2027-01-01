---
"@cosmicdrift/kumiko-bundled-features": patch
---

The user field `passwordHash` is readable by the system role only. `user:query:user:me`, `detail` and `list` returned the hash to a SystemAdmin over HTTP; they no longer do. Writing it is unchanged.

<!-- kumiko-changes
feature: user
type: fix
title: No user query returns the password hash
detail: me, detail and list handed the password hash to a SystemAdmin. The field is now readable by the system role only.
-->
