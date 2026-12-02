---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

New auth-passkey feature: register passkeys and sign in with them, with browser helpers.

<!-- kumiko-changes
feature: auth-passkey
type: improvement
title: Passkey sign-in with auth-passkey
detail: createAuthPasskeyFeature({ rpId, rpName, origins }) stores WebAuthn credentials per user, registers and verifies them with required user verification, and signs in through POST /api/auth/passkey/login-options and /login-verify, which are mounted when the feature is. A passkey login counts as two factors and skips the MFA step. Removing a passkey signs out all other sessions and access tokens. Adding one needs a confirmed address and a fresh confirmation (the current password, plus the 2FA code when the user has one; an account with neither confirms with a code mailed to its address), keeps the other sessions signed in and mails the owner "A new passkey was added". The feature requires the delivery feature; pass mfaVerifier (composeAuthStack wires it from auth-mfa) so enrolled users are asked for their code. The ./auth-passkey/web subpath offers registerPasskey, signInWithPasskey and isPasskeySupported on the native browser API.
-->
