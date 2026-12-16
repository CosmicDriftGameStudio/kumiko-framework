---
"@cosmicdrift/kumiko-renderer": patch
---

Live lists in a hidden browser tab no longer refetch. They catch up with one refetch when the tab is shown again, and only if something changed.

<!-- kumiko-changes
feature: renderer
type: fix
title: Live lists pause in a hidden browser tab
detail: Polling already paused while the page was hidden, live refetches did not, so a forgotten tab kept loading on every change. Live queries, infinite lists, tab counts and the navigation tree now hold the signal back and refetch once when the page is visible again. The in-app inbox and presence keep running in the background.
migration: None.
-->
