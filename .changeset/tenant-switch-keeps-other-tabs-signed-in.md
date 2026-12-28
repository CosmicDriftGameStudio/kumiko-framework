---
"@cosmicdrift/kumiko-bundled-features": patch
---

A tab no longer claims that the session ended when another tab just switched the tenant. It reads the session once more before it asks for a sign-in; a session that really ended shows the sign-in about 0.3 seconds later than before.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: A tenant switch in another tab no longer shows the sign-in in open tabs
-->
