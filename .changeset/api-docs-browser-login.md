---
"@cosmicdrift/kumiko-bundled-features": patch
---

Generated API docs explain the browser login with session cookie and CSRF token.

<!-- kumiko-changes
feature: agent-tools
type: improvement
title: API docs describe sign-in for a browser frontend
detail: The Authentication section of the generated overview page now covers POST /api/auth/login, the kumiko_auth and kumiko_csrf cookies, the second-factor steps (mfaRequired, POST /api/auth/mfa/verify), when the cookie names carry the __Host- prefix (auth.secureCookies, no cookieDomain), the X-CSRF-Token header, auth.allowedOrigins (without it: the app's public origin and the API's own host), auth.unsafeSkipOriginCheck and the missing CORS headers, in all five languages. Run `bun kumiko api-docs` after the upgrade.
-->
