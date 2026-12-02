---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Auth routes for the new sign-in ways: `POST /api/auth/request-login-code`, `/api/auth/login-with-code` and `/api/auth/passkey/login-options` + `/login-verify`, mounted when the matching handlers are registered.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Sign-in routes for code and passkey login
detail: createAuthRoutes takes loginCode and passkey, and every sign-in route answers through one shared outcome helper (session cookie, MFA challenge or MFA setup). runProdApp and runDevApp mount the routes from the registered handlers, so loginMethods is chosen once, on the auth-email-password feature or in the auth block that builds it. Passkey sign-in no longer goes through session-exchange, which still refuses to run next to auth-mfa. loginMethods with "code" next to the auth-mfa e-mail factor fails the boot.
-->
