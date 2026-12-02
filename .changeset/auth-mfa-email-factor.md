---
"@cosmicdrift/kumiko-bundled-features": minor
---

auth-mfa can offer a code sent by e-mail as a second factor next to the authenticator app, with its own setup, sign-in step, resend and disable flow.

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: E-mail code as second factor
detail: createAuthMfaFeature accepts factors (default ["totp"], or ["totp", "email"]). The e-mail factor is a presence-only user-mfa-email row; setup, sign-in and disable run on 6-digit codes mailed to the account address, with the same attempt lockout and credential revocation as TOTP. A user has at most one active factor and requiredPolicy is met by either. Needs the delivery feature and a table for the new entity. The status query also reports the active method. New anonymous queries challenge-info and mfa-options let MfaVerifyScreen and MfaSetupPreauthScreen follow the server config without props; createAccountSecurityFeature takes the mounted auth-mfa feature as authMfa to derive its panels (mfaFactorsFromFeature).
-->

<!-- kumiko-changes
feature: auth-mfa
type: breaking
title: auth-mfa needs the read_user_mfa_email table in every app
detail: createAuthMfaFeature registers the user-mfa-email entity for every factor set, and the status query, the challenge check and the enable guards read read_user_mfa_email, so MFA status and login fail until the table exists. auth-passkey, new in the same release, adds read_user_passkey for apps that mount it.
migration: Run `bunx kumiko-schema generate` in the app, review the generated migration (it creates read_user_mfa_email, plus read_user_passkey if auth-passkey is mounted) and apply it before deploying; `bunx kumiko-schema validate` reports the drift until then.
affects: createAuthMfaFeature
-->

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: A code login that claims an unconfirmed account removes its second factors
detail: When a mailed code proves the mailbox of an account whose address was never confirmed, auth-mfa and auth-passkey delete the TOTP, e-mail-code and passkey rows of that user through the credentialRevoker extension (reason "email-ownership-claimed"). Normal password and MFA changes leave those rows alone.
-->
