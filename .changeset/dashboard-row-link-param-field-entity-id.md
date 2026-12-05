---
"@cosmicdrift/kumiko-renderer": patch
---

A dashboard list `rowLink` with `paramField` opens the detail screen with the row's value as its record id; before, the value was handed over bare and the detail screen got no id.

<!-- kumiko-changes
feature: renderer
type: fix
title: dashboard list rowLink paramField passes the record id
detail: A dashboard list panel with rowLink { screen, paramField } now opens the target screen with the string in that row field as its record id. Before, the bare value was passed where an object with entityId is expected, so a projectionDetail target opened without an id and failed with "needs a row id in the path". An empty or non-string value opens the screen without an id.
-->
