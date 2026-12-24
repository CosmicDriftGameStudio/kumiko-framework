---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

The trash cleanup no longer deletes rows whose blockDelete retention is still running.

<!-- kumiko-changes
feature: data-retention
type: fix
title: Deleted rows stay until their retention period is over
detail: The soft-delete cleanup purged a row and its files once the trash period (30 days by default) was over, even when the entity had to be kept longer under a blockDelete retention. From this version on such a row goes only when both have run out, the trash period and keepFor counted from the reference field of the effective policy (entity, tenant preset, tenant override). For a row whose reference field is empty keepFor counts from its deletion. Months and years in keepFor are now calendar months and years, they were 30 and 365 days. The trash of an entity that declares blockDelete no longer shows one period for all rows. When a tenant override is unreadable or lacks keepFor or strategy, and no other policy applies, all rows of that entity stay, the job logs a warning and policy-for answers `override-incomplete`; destroying another tenant keeps such rows as well. Rows already deleted and still in the trash are covered from the next cleanup run on; rows purged by earlier runs do not come back. Without data-retention mounted, an entity that declares blockDelete is not purged at all and the job logs a warning. Check your own user-data delete hooks: deleted rows of such entities now stay for years, so a hook that anonymizes them through `executor.update` has to pass `includeDeleted: true`, or it fails with not_found and the erasure of the person rolls back.
-->
