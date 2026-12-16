---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-server-runtime": patch
---

<!-- kumiko-changes
feature: auth-email-password
type: breaking
title: loginLink next to auth-mfa needs an mfaStatusChecker, and mintSessionAndRespond no longer carries signedInAt
detail: Booting `auth-email-password` with `loginLink` next to `auth-mfa` now fails unless an `mfaStatusChecker` is wired. `mintSessionAndRespond` drops `signedInAt` unless `signedInNow` or the new `carrySignInFrom` option is given.
affects: loginLink, mfaStatusChecker, mintSessionAndRespond, carrySignInFrom
migration: Apps that mount `loginLink` together with `auth-mfa` pass an `mfaStatusChecker` to `auth-email-password`. Callers of `mintSessionAndRespond` that relied on a carried `signedInAt` pass `carrySignInFrom` with the session whose sign-in time should carry over, or `signedInNow` for a fresh sign-in.
-->

<!-- kumiko-changes
feature: auth-foundation
type: fix
title: Token locks, claim hooks and sign-in proof hardened
detail: A token user (`user.pat`) is now locked to its tenant even when it reaches the dispatcher without a request context; the bearer middleware answers 500 in that case. Claim hooks of a token request resolve for the owner (the token's `pat` is stripped), run once per request and no longer count against the implicit system-scope rate limit (600/min per tenant and handler). server-runtime exempts session-exchange handlers from the MFA gate by qualified name.
-->
