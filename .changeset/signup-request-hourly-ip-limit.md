---
"@cosmicdrift/kumiko-bundled-features": patch
---

`signup-request` limits each client IP per hour instead of per minute.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Self-registration mails are limited per client IP and hour
detail: One client IP can request ten activation mails at once, then about one every six minutes (10 per hour, was 10 per minute). The response stays 200 for every request, a request over the limit sends no mail. Together with the existing per-address limits this keeps a single script from mailing thousands of strangers through the signup form; no captcha or third-party service is involved.
migration: End-to-end suites that request more than ten signups per hour from one client IP must send a distinct client IP per signup (`X-Forwarded-For` with `trustedProxyHops`), as the framework's own signup tests do.
-->
