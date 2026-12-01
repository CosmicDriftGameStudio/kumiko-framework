---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-cli": patch
---

Search lists refetch after the index holds the write, and `kek rewrap` prints how many subjects a concurrent run took over.

<!-- kumiko-changes
feature: framework
type: fix
title: Search lists no longer refetch before the search index holds the write
detail: The search consumer sends a `search.indexed` frame per tenant and entity type once the index accepted the write, because the entity's own event frame often arrives earlier. Held events send nothing, and a failing publish is logged without holding the cursor. `SearchEventConsumerOptions.onIndexed` exposes the hook.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Queries with a search term refetch on the index-commit signal
detail: `useQuery({ live: true })` refetches on `search.indexed` only when the payload has a non-empty `search`; other queries ignore it. `useLiveRefetch` refetches on it by default and takes `refetchOnSearchIndexed: false` to opt out. The event type is exported as `SEARCH_INDEXED_EVENT_TYPE`.
-->

<!-- kumiko-changes
feature: cli
type: fix
title: kek rewrap reports subjects skipped because a concurrent run moved them
detail: The summary of `kumiko kek rewrap` has a `skipped concurrent` line next to `skipped erased`.
-->
