---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
---

The boot rule file-storage/provider-env-missing accepts a provider chosen through appOverrides, not only the FILE_STORAGE_PROVIDER environment variable.

<!-- kumiko-changes
feature: file-storage
type: fix
title: Boot accepts a file provider set through appOverrides
detail: An app that selects its file provider with appOverrides for file-foundation:config:provider no longer aborts boot with file-storage/provider-env-missing. A non-empty override counts like the env variable; with neither, the rule still rejects.
-->
