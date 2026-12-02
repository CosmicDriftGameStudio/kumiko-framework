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
detail: Pass loginMethods ["password", "code"] to register request-login-code and login-with-code; the code runs through the same status, membership and MFA gates as the password login, and request-login-code answers every address alike. The default stays ["password"]. The login screen shows "Email me a sign-in code" and submits a mail link carrying requestId and code by itself; login-options reports the offered methods. Needs the delivery feature and, for the HTTP routes, matching auth-route wiring.
-->
