---
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-dev-server": patch
---

The guards share one search per file and node kind, and the dev server's event dispatcher polls once a second.

<!-- kumiko-changes
feature: guards
type: improvement
title: Guard runs need less CPU time, and the dev server stops polling for events every 50 ms
detail: The guards asked ts-morph for the same node kinds over the same files again and again (call expressions in 37 places); the answer is now kept per file, and the access-log guard skips files that name neither the table nor its definition. Findings are unchanged. The dev server's event dispatcher is woken by NOTIFY and polls every second as a safety net, as in production, instead of every 50 ms.
-->
