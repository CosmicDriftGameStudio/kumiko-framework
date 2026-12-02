---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

auth-email-password runs without passwords when `loginMethods` has no `"password"`, and the login screen offers a passkey button and autofill.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Passwordless apps and passkey button on the login screen
detail: With loginMethods ["code"] signup-confirm and invite-signup-complete create the account without a password (a password in the request is ignored), invite-accept-with-login takes requestId and code from request-login-code instead of a password, and login, change-password, request-password-reset, reset-password, request-initial-password and the account-unlock handlers are not registered. Combining passwordReset, accountLockout or accountUnlock with loginMethods without "password" fails at boot (auth-email-password/passwordless-with-password-option). The activation mail asks to confirm the account instead of promising a password. An existing account with a password signs in by code as before; its hash stays untouched. login-options reports passkey next to loginMethods; the login screen shows "Sign in with a passkey" and, where the browser supports it, passkey autofill on the address field. The routes for signup-confirm, invite-accept-with-login and invite-signup-complete must accept a request without password.
-->
