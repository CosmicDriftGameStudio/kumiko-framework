---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

The trash cleanup no longer deletes rows whose blockDelete retention is still running.

<!-- kumiko-changes
feature: data-retention
type: fix
title: Deleted rows stay until their retention period is over
detail: The soft-delete cleanup purged a row and its files once the trash period (30 days by default) was over, even when the entity had to be kept longer under a blockDelete retention. From this version on such a row goes only when both have run out, the trash period and keepFor counted from the reference field of the effective policy (entity, tenant preset, tenant override). A row whose reference field is empty stays. When a tenant override lacks keepFor or strategy and nothing else supplies them, all rows of that entity stay and the job logs a warning; destroying another tenant keeps such rows as well. Rows already deleted and still in the trash are covered from the next cleanup run on; rows purged by earlier runs do not come back. Without data-retention mounted, an entity that declares blockDelete is not purged at all and the job logs a warning.
-->
