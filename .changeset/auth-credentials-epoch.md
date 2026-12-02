---
"@cosmicdrift/kumiko-bundled-features": patch
---

A password change, an MFA change or an account claim now also ends sign-ins and setup tokens that began before it.

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: Tokens and sign-ins from before a credential change are refused
detail: revokeAllUserCredentials now also stamps a per-user credentials epoch in Redis (when given redis, and again after the handler commits when given afterCommit; every bundled caller passes both). Login (password, code and passkey), the MFA challenge, setup and pre-auth tokens, and passkey ceremonies that started before the stamp are refused, so a token minted by an earlier holder of the account does not survive a password change, an MFA change or the claim of an unconfirmed address. The MFA token codec carries its issue time; tokens signed by an older version count as issued at 0 and stop working at the next credential change. mfaVerifier callbacks read through ctx.systemDb in a system-scope handler and inside the caller's own tenant otherwise, and fail closed when the context has neither.
-->
