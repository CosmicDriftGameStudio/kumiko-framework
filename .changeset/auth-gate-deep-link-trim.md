---
"@cosmicdrift/kumiko-bundled-features": patch
---

auth-gate trims trailing slashes with a loop.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Deep-link detection trims trailing slashes in linear time
detail: A long run of slashes in the browser URL no longer makes the login deep-link check quadratic.
-->
