---
"@cosmicdrift/kumiko-bundled-features": patch
---

The per-address counter is incremented and given its expiry in one Redis script. Before, a crash between the two commands left a counter without expiry that locked the address out for good.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: The hourly login-link budget per address always expires
detail: The per-address counter is incremented and given its expiry in one Redis script. Before, a crash between the two commands left a counter without expiry that locked the address out for good.
affects: request-login-link
migration: none
-->
