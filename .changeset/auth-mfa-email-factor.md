---
"@cosmicdrift/kumiko-bundled-features": patch
---

auth-mfa can offer a code sent by e-mail as a second factor next to the authenticator app, with its own setup, sign-in step, resend and disable flow.

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: E-mail code as second factor
detail: createAuthMfaFeature accepts factors (default ["totp"], or ["totp", "email"]). The e-mail factor is a presence-only user-mfa-email row; setup, sign-in and disable run on 6-digit codes mailed to the account address, with the same attempt lockout and credential revocation as TOTP. A user has at most one active factor and requiredPolicy is met by either. Needs the delivery feature and a table for the new entity. The status query also reports the active method. New anonymous queries challenge-info and mfa-options let MfaVerifyScreen and MfaSetupPreauthScreen follow the server config without props; createAccountSecurityFeature takes the mounted auth-mfa feature as authMfa to derive its panels (mfaFactorsFromFeature).
-->
