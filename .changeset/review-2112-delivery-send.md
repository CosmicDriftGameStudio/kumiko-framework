---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Delivery send path: collected notices are only closed once their mail is out, a failed send retries
after 3 seconds, then exponentially, 7 times over about 6 minutes (option `sendRetryDelayMs`), a mail stuck as queued for a day is failed and sent
again, one recipient's error or a Redis outage at the rate limit no longer stops a send, and a
collected mail lists at most 50 entries and counts the rest. A channel can postpone a send by
throwing `ChannelDeferredError`; a throttled WhatsApp account no longer loses templates.
`buildChannelContext` takes its optional arguments as one options object.

<!-- kumiko-changes
feature: delivery
type: fix
title: Collected notices survive a failed mail
detail: Waiting notices are removed only after the collected mail was sent. delivery.send retries first after 3 seconds, then exponentially, 7 times over about 6 minutes. A collected mail lists at most 50 entries and links the app for the rest.
-->

<!-- kumiko-changes
feature: delivery
type: breaking
title: buildChannelContext takes one options object
detail: The optional arguments after `tenantConfig` (filesForTenant, idempotencyKey, log, notifyCallId, subjectKey, platformConfig) moved into one options object.
migration: Pass `{ filesForTenant, idempotencyKey, log, notifyCallId, subjectKey, platformConfig }` as the seventh argument of `buildChannelContext` instead of positional values.
affects: buildChannelContext
-->
