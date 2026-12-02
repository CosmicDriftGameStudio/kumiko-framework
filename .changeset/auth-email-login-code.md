---
"@cosmicdrift/kumiko-bundled-features": patch
---

New shared building block for 6-digit e-mail sign-in codes: a Redis code store with attempt limit and single use, plus the mail body.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Shared e-mail sign-in code store and mail body
detail: createEmailLoginCodeStore issues 6-digit codes bound to a requestId, stores only hashes in Redis and verifies them atomically with an attempt limit and single use. Exported as ./shared/email-login-code for apps with their own login; buildLoginCodeMailBody builds the matching mail.
-->
