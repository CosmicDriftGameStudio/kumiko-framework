---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

auth-email-password gets an optional sign-in by 6-digit code that arrives by mail, chosen with the new `loginMethods` option.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Sign in with a code sent by mail
detail: Pass loginMethods ["password", "code"] to register request-login-code and login-with-code; the code runs through the same status, membership and MFA gates as the password login, and request-login-code answers every address alike. The default stays ["password"]. The login screen shows "Email me a sign-in code" as a secondary button; a mail link carries the requestId in the query and the code in the fragment; it pre-fills the code only when the browser started that request and waits for the Sign in button, so opening a link never signs in by itself and a foreign link cannot sign the visitor in to another account. There is no hard lockout: an account with 10 wrong codes in 24 hours gets one guess per requestId instead of 5, and a correct code resets that. Code requests are limited to 3 per 15 minutes per address and IP and 10 per hour per address; an IP that signed in to the account in the last 30 days skips the hourly limit, so strangers cannot lock the owner out. login-options reports the offered methods. Needs the delivery feature and, for the HTTP routes, matching auth-route wiring.
-->
