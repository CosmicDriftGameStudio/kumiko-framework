---
"@cosmicdrift/kumiko-framework": patch
---

createFileRefFromBytes and createFileRefFromStream take an optional keyCategory, and tenantKeyCategoryPrefix gives the prefix an app filters to find its own throwaway files.

<!-- kumiko-changes
feature: framework
type: improvement
title: keyCategory marks an app's own files in the storage key
detail: With keyCategory (kebab-case, no slash) the key becomes <tenant>/~cat/<category>/... or nobackup/<tenant>/~cat/<category>/... with backup false. tenantKeyCategoryPrefix(tenantId, keyCategory, { backup: false }) returns that prefix. Without a category the key is unchanged; sweeps and tenant destroy treat categorized keys like any other.
-->
