---
"@cosmicdrift/kumiko-bundled-features": patch
---

Retention, tenant destruction and user forget now reach soft-deleted rows.

<!-- kumiko-changes
feature: data-retention
type: fix
title: retention anonymizes soft-deleted rows
detail: The cleanup selected soft-deleted rows but its anonymize update answered not_found for them, so personal data of a deleted row stayed stored past `keepFor` without a report. Destroying a tenant failed outright when a held entity contained a soft-deleted row. Both updates now include deleted rows; the row stays deleted. This also makes `reference: "deletedAt"` usable for entities whose period runs from the deletion.
-->

<!-- kumiko-changes
feature: user-data-rights-defaults
type: fix
title: user forget reaches trashed files and soft-deleted accounts
detail: Forgetting a user left the uploader id on trashed files and the profile of a soft-deleted account in place, because the updates answered not_found and the file result was discarded. Both updates now include deleted rows, and a failed uploader update fails the forget so the next run retries it.
-->
