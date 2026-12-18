---
"@cosmicdrift/kumiko-renderer": patch
---

Renderer fixes for forms, lists and the query cache: a failed refetch after a version conflict no longer repeats the stale save, record switches reset the edit form, reopened config screens wait for a fresh answer, row decoration recovers after a failed or refused request, bundled live frames replace older pushed rows, the in-app inbox keeps a pending reload when opened, list headers keep local state, and notices on native action forms and related-list pages scroll below the navigation bar. Adds `QueryLoadOutcome` and `refetchWithOutcome` to `useQuery`.

<!-- kumiko-changes
feature: renderer
type: fix
title: Forms keep input, lists and caches show current values
detail: A refetch that fails after a version conflict cancels the merge instead of repeating the stale save; record switches reset the edit form; reopened config screens refetch retained answers; row decoration recovers; bundled live frames replace older pushed rows; the inbox keeps a pending reload; native notice states scroll below the nav bar. Adds `QueryLoadOutcome` and `useQuery().refetchWithOutcome`.
migration: None.
-->
