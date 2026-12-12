---
"@cosmicdrift/kumiko-bundled-features": patch
---

The static sign-in helpers accept the page language, so the e-mail code arrives in the language of the page.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: static sign-in helpers send the page language
detail: `loginWithPassword`, `verifyMfaCode` and `resendMfaEmailCode` from `auth-email-password/static-login` take an optional last `{ locale }` argument and send it as `X-Locale`. A Spanish sign-in page in a German browser now gets the e-mail code in Spanish. `mountStaticLoginForm` takes a `locale` option and passes it on. Calls without the argument behave as before.
-->
