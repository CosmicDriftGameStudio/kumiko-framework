---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

<!-- kumiko-changes
feature: auth
type: fix
title: Token locks, login-link boot check, claim hooks and sign-in proof hardened
detail: A token user (`user.pat`) is now locked to its tenant even when it reaches the dispatcher without a request context; the bearer middleware answers 500 in that case. Claim hooks of a token request resolve for the owner (the token's `pat` is stripped), run once per request and no longer count against the implicit system-scope rate limit (600/min per tenant and handler). Booting `auth-email-password` with `loginLink` next to `auth-mfa` now fails unless an `mfaStatusChecker` is wired, and server-runtime exempts session-exchange handlers from the MFA gate by qualified name. `mintSessionAndRespond` drops `signedInAt` unless `signedInNow` or the new `carrySignInFrom` option is given.
migration: Apps that mount `loginLink` with `auth-mfa` pass an `mfaStatusChecker`. Callers of `mintSessionAndRespond` that relied on a carried `signedInAt` pass `carrySignInFrom`.
-->
