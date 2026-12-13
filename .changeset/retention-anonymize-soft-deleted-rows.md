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
detail: Forgetting a user left the uploader id on trashed files and the profile of a soft-deleted account in place, because the updates answered not_found. Both updates now include deleted rows. A failed update of a file, a profile or an invitation now fails the forget so the next run retries it; before, the result was discarded.
-->

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: a soft-deleted account with a due deletion request reaches Deleted
detail: The forget cleanup picked up soft-deleted accounts but its status update answered not_found, so the run failed on every attempt and the request never completed.
-->
