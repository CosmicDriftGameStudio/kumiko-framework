---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

Timeline screens take `panels` (stat groups above the lanes, queried with the shown window), `actions` (header buttons: navigate, writeHandler, clientAction) and `actionsRecordQuery` (the row the actions read their payload from).

<!-- kumiko-changes
feature: renderer
type: improvement
title: Stat panels and header actions on timeline screens
detail: A timeline screen can show stat groups above its lanes and buttons in its header; panel queries and the optional actionsRecordQuery get the shown window and filter, and actions wait for that row while it loads.
-->
