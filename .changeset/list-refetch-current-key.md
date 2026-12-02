---
"@cosmicdrift/kumiko-renderer": patch
---

A list row action whose write outlives a change of the list query (for example a debounced search that lands while the write runs) now reloads the rows the list shows when the write completes, not the query from the moment of the click.

<!-- kumiko-changes
feature: renderer
type: fix
title: A row write reloads the list query shown at completion
detail: When a debounced search lands while a row action write is still running, the list now reloads the searched rows after the write instead of the unfiltered query from the click, so the row shows its new state.
-->
