---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Fixes for data retention, explicit opt-ins, seeding, purge logging, mail button and sign-in texts, and for lists, option fields and action forms.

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

<!-- kumiko-changes
feature: entity-list
type: fix
title: Arranging only with the whole list
detail: The drag handles also stay away while a default filter hides rows, and come back once it is cleared. A related list offers them only while no filter value is set.
-->

<!-- kumiko-changes
feature: entity-list
type: fix
title: Open sub-lists reload in place
detail: A write outside a sub-list reloads its rows and keeps its search, sort and filters.
-->

<!-- kumiko-changes
feature: entity-list
type: fix
title: Arrow keys move sub-rows across groups on the web
detail: At the first or last sub-row the arrow keys lead into the neighbouring group, like dragging.
-->

<!-- kumiko-changes
feature: data-table
type: fix
title: The native list keeps its place when arranging starts
detail: Loading the last page or clearing a search no longer resets the scroll position.
-->

<!-- kumiko-changes
feature: fields
type: fix
title: A failed options query is shown
detail: A select or multiSelect with optionsQuery shows the error and a retry button.
-->

<!-- kumiko-changes
feature: action-form
type: fix
title: Undo on a form that stays open
detail: With undo declared the success message is a toast with an undo button. Links, facts, hints and downloads stay in the box.
-->

<!-- kumiko-changes
feature: delivery
type: fix
title: A failed preference save reloads the settings
detail: The settings screen shows the server state after an error.
-->
