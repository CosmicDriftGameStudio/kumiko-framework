---
"@cosmicdrift/kumiko-renderer": patch
---

`useReloadQueries()` lets a custom panel reload every mounted query of one type, so a list on the same screen shows a row the panel just created.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Custom panels can reload the lists on their screen
detail: Call `const reloadQueries = useReloadQueries()` and, after a successful write, `reloadQueries("<feature>:<query>")`. Every mounted query of that type reloads with its current page, sort and search. Useful for entities without live signals, such as user-scoped global entities.
-->
