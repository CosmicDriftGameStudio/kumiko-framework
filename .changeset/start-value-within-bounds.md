---
"@cosmicdrift/kumiko-renderer": patch
---

The start value of an empty native date or time field respects `min` and `max`.

<!-- kumiko-changes
feature: renderer
type: fix
title: The suggested date of an empty native field stays within its bounds
detail: Choosing a value in an empty date or time field suggested today or the next full hour even when that was before the minimum or after the maximum of the field.
-->
