---
"@cosmicdrift/kumiko-bundled-features": patch
---

New auth-passkey feature: register passkeys and sign in with them, with browser helpers.

<!-- kumiko-changes
feature: auth-passkey
type: improvement
title: Passkey sign-in with auth-passkey
detail: createAuthPasskeyFeature({ rpId, rpName, origins }) stores WebAuthn credentials per user, registers and verifies them with required user verification, and signs in through POST /api/auth/passkey/login-options and /login-verify, which are mounted when the feature is. A passkey login counts as two factors and skips the MFA step. Adding or removing a passkey signs out all other sessions and access tokens. The ./auth-passkey/web subpath offers registerPasskey, signInWithPasskey and isPasskeySupported on the native browser API.
-->
