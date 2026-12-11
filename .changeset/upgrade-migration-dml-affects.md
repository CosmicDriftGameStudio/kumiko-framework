---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-cli": patch
---

kumiko-upgrade no longer marks the Migration-DML Guard entry as not applicable for apps the guard fails.

<!-- kumiko-changes
feature: guards
type: fix
title: kumiko-upgrade decides the Migration-DML Guard entry with the guard's own rule
detail: The upgrade scan resolved the Migration-DML Guard entry as not applicable when no file contained the text INSERT INTO read_ or a similar phrase, which misses quoted and multi-line statements in old migrations; the push hook then failed. The entry now stays open whenever the guard finds DML on a read_* or kumiko_* table in a migration, and the upgrade output names the baseline command.
migration: If kumiko-upgrade already marked the Migration-DML Guard entry as not applicable and the guard fails, freeze the old migrations once with bunx kumiko-guards guards --write-baseline --guard="Migration-DML Guard" and commit .kumiko-migration-dml-baseline.json.
-->
