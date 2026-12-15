---
"@cosmicdrift/kumiko-bundled-features": minor
---

`invite-create` is rate limited per tenant and per invited address.

<!-- kumiko-changes
feature: auth-email-password
type: breaking
title: Invitations are limited per tenant and per address
detail: A tenant sends at most 50 invitations at once, then about two per hour (`tenant+handler`, 50 per 24 hours). One address gets at most 5 invitations from the same tenant at once, then about one every five hours; plus-addressed variants count as the same address. A call over a limit answers 429 `rate_limited` and sends no mail. Calls by members who may not invite do not count. `system-invite-create` (waitlist, bootstrap) is not limited.
migration: An app that mounts the invite flow without Redis and without self-registration or password reset no longer boots, because payload rate limits need the rate-limit resolver. `invite-create` already failed at request time without Redis. End-to-end suites that invite more than 50 addresses per tenant, or one address more than 5 times, within one run need fresh tenants or addresses.
affects: auth-email-password
-->
