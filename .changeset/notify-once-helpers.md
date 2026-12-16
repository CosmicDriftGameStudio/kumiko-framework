---
"@cosmicdrift/kumiko-bundled-features": patch
---

A job can read whether a notification was ever sent under a key, so it tells each member once, however long ago the first one was.

<!-- kumiko-changes
feature: delivery
type: improvement
title: A job can read delivery attempts by key in its own tenant
detail: `delivery:query:attempts-by-keys` also answers the system identity of a job, limited to the job's tenant. Skipped attempts are listed too, so a notification stays sent once even when the member switched a channel off and the one-day idempotency window has passed. A SystemAdmin still reads across tenants.
affects: delivery:query:attempts-by-keys
migration: None.
-->
