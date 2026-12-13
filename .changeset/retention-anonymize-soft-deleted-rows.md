---
"@cosmicdrift/kumiko-bundled-features": patch
---

Retention anonymize and expired blockDelete now reach soft-deleted rows.

<!-- kumiko-changes
feature: data-retention
type: fix
title: retention anonymizes soft-deleted rows
detail: The cleanup selected soft-deleted rows but its anonymize update answered not_found for them, so personal data of a deleted row stayed stored past `keepFor` without a report. Destroying a tenant failed outright when a held entity contained a soft-deleted row. Both updates now include deleted rows; the row stays deleted. This also makes `reference: "deletedAt"` usable for entities whose period runs from the deletion.
-->
