---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Login, session exchange and invite login read the active membership in their own transaction instead of through a second pool connection; parallel logins no longer block each other.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Parallel logins no longer block each other
detail: Login, session exchange and invite login read the active membership (and the auth claims) in their own transaction instead of through a second pool connection; parallel logins no longer block each other.
-->
