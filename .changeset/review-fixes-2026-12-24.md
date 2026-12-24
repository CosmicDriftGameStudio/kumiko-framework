---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Fixes for data retention, explicit opt-ins, seeding, purge logging, mail button and sign-in texts.

<!-- kumiko-changes
feature: data-retention
type: fix
title: An override nobody can apply is reported as skipped
detail: The cleanup result lists the entity with the reason override_incomplete, and the warning says the rows are kept until the override is fixed.
-->

<!-- kumiko-changes
feature: delivery
type: fix
title: Switching on a category counts as an explicit opt-in
detail: delivery:query:opted-in-user-ids with explicitOptInOnly also lists members who switched on the notification's category. A never for the single notification still wins. The quiet hours hint says that outdated messages are dropped and the combined email keeps its times.
-->

<!-- kumiko-changes
feature: reference-data
type: fix
title: Seeding compares dates and unreadable timestamps without failing
detail: An unchanged date field is no longer updated on every boot, and a timestamp value that is no ISO instant no longer stops the second boot.
-->

<!-- kumiko-changes
feature: files
type: fix
title: A failed purge is logged with its cause
detail: Purging inbound mail and file references logs the record id and the error kind, never storage keys or adapter texts.
-->

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Password mail button and first-time link
detail: The button of the reset mail reads "Set password". The first-time link on the sign-in page is hidden when the page offers self-signup.
-->
