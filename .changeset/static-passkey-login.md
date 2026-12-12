---
"@cosmicdrift/kumiko-bundled-features": patch
---

Static login pages can sign in with a passkey and handle the mail code as second factor, and passkey origins may use http on `*.localhost`.

<!-- kumiko-changes
feature: auth-passkey
type: improvement
title: Passkey sign-in for static login pages
detail: The new subpath auth-passkey/static-login exports isPasskeySupported and signInWithPasskey, which answers like loginWithPassword (success with landingPath, failure with reason and retryAfterSeconds) or cancelled. It imports only pure modules, so a plain script can use it without React or the renderer; the React client shares the same core. createAuthPasskeyFeature now accepts http origins on any *.localhost host as well as localhost.
-->

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Mail-code second factor on static login pages
detail: auth-email-password/static-login exports mfaChallengeFactor (totp, email or undefined) and resendMfaEmailCode (resent with the replacement challengeToken and maskedEmail, or a failure with reason and retryAfterSeconds), both callable anonymously with the challenge token.
-->
