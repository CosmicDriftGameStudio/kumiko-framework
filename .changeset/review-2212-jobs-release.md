---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

`discardQueuedJobs` also drops jobs that a running job hands from one lane to the other. The unsubscribe page no longer contradicts itself when some other workspaces stop the emails and others keep them. The formal German catalog gained the retry text of the email change confirmation.

<!-- kumiko-changes
feature: delivery
type: fix
title: The unsubscribe page stays consistent across workspaces, and discarding queued jobs covers handovers between lanes
detail: New i18n keys `mail.unsubscribe.scopeMixedElsewhere` and `mail.unsubscribe.scopeMixedElsewhereDone` for a link whose own workspace is locked while the others are partly locked. `discardQueuedJobs` drains all lanes together until none has an active job, within one 5 s deadline. `auth.confirmEmailChange.retryBody` added to the formal German catalog.
migration: None.
-->
