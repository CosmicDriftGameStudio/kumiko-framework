---
"@cosmicdrift/kumiko-bundled-features": patch
---

Address mail limits count per caller IP with an hourly ceiling, access tokens and passkeys share one re-authentication step, and the mail blocks take a heading level and button options.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Mail-sending auth requests are limited per address and IP
detail: Password reset, e-mail verification, signup and code requests used one bucket per address across all callers (3 per 15 minutes), which let anyone who knew an address block its owner. They now count 3 per 15 minutes per address and caller IP, plus a loose ceiling of 10 per hour per address across IPs against mail bombing. Needs trustedProxyHops behind a proxy, otherwise all callers share one IP.
-->

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: The MFA code verifier reports the factor method
detail: createMfaCodeVerifier results carry an optional method ("totp" or "email"); an e-mail-factor user is reported as enrolled with method "email" so the caller asks for a mailed code. MfaCodeVerifyResult and personal-access-tokens' PatMfaVerifyResult gain the optional field; custom verifiers that return only enrolled and ok keep working.
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: Creating an access token uses the shared re-authentication step
detail: The create handler now runs the password and MFA check through the same step as adding a passkey. Behavior for accounts with a password and an authenticator app is unchanged; an account whose second factor is the mailed code is refused, since the token screen has no mail-code path.
-->

<!-- kumiko-changes
feature: shared
type: improvement
title: mailHeading takes a level, mailButton takes paragraph options
detail: mailHeading(text, level) renders h1 to h3 (default 2, as before); mailButton(label, linkVariable, options) accepts the same paragraph options as mailParagraph. Existing calls render the same HTML.
-->
