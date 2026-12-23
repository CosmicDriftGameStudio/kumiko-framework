---
"@cosmicdrift/kumiko-framework": patch
---

Event delivery, batch writes, queries, projection rebuilds and the row access of the executor read as named steps, and the parts with their own job moved into their own files. Behaviour stays the same except for one wrong name in an error log.

<!-- kumiko-changes
feature: framework
type: improvement
title: Event delivery, batch writes, queries and projection rebuilds read as named steps
detail: The consumer state row, the projection progress queries, the row loading and the field encryption of the executor moved into files of their own. No behaviour change.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: A failing batch hook is logged under its own name
detail: When postSaveBatch or postDeleteBatch hooks have different priorities, the error log named the hook at the same place of the unsorted list instead of the one that failed.
-->
