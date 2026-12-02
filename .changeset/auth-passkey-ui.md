---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-dev-server": patch
---

Passkey management in the account dashboard, and composeAuthStack hands auth-mfa to account-security.

<!-- kumiko-changes
feature: auth-passkey
type: improvement
title: Manage passkeys in account-security
detail: Pass authPasskey (the mounted auth-passkey feature) to createAccountSecurityFeature to show a list of your passkeys with rename and delete, plus an add button; add authPasskeyClient() from ./auth-passkey/web to your client features. composeAuthStack now passes the auth-mfa feature to account-security itself, so the MFA panels follow its factors without a second option. Passkey sign-in checks the user's roles as a string array.
-->
