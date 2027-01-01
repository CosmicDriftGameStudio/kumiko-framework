---
"@cosmicdrift/kumiko-server-runtime": patch
---

The search index is built for the rows of every tenant again, also with row level security on.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: Search switched on later finds the older records
detail: With row level security on, the reindex at start saw no tenant, indexed nothing and still recorded the work as done, so records written before search was switched on were never found. The first start after this update builds the search index once more, in the background. Set KUMIKO_SKIP_SEARCH_REINDEX=1 to turn that off.
-->
