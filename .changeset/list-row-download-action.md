---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A projectionList, relatedList or entityList `rowActions` entry can be `kind: "download"`: one click calls its `query` with `{ ids: [row.id] }` (or the row's `payload` pick) and downloads the file the query returns, like a one-row bulk download.

<!-- kumiko-changes
feature: renderer
type: improvement
title: download row action for lists
detail: A row action with kind "download" (id, label, query, optional icon, display, visible, disabled, payload) on a projectionList, relatedList or entityList downloads the row's file with one click. The query gets { ids: [row.id] } by default, the same payload a bulk download sends for one selected row, or the row fields picked by payload. The answer { fileName, url } is handled like a bulk or toolbar download; a failure or an unusable url shows an error toast. The query must be registered, checked at boot. A host without a browser download (native) does not show the action. An object-typed use of the same kind stays what it was, a projectionDetail header action.
-->
