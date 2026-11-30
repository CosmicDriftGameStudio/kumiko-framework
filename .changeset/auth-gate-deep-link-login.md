---
"@cosmicdrift/kumiko-bundled-features": patch
---

Logging in through the auth gate on a deep link keeps the page the visitor asked for.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Login on a deep link no longer jumps to the post-auth landing
detail: The auth gate renders the login in place when no `loginUrl` is set. After a successful login (and MFA verify or setup) the landing path replaced the requested page, e.g. `/members`. The gate now tells the login screen when the URL is neither the app root nor the login route; then only a `next` in the URL is followed. On `/`, on the login route and with a custom `loginUrl` the landing still applies, and a standalone `LoginScreen` is unchanged.
-->
