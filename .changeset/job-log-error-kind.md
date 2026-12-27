---
"@cosmicdrift/kumiko-framework": patch
---

A failed job now writes the kind of error (class and code, such as `Error (EENVELOPE)`) to the server log as `errorKind`. The error text itself stays in the job run record as before.

<!-- kumiko-changes
feature: framework
type: improvement
title: Failed jobs name the kind of error in the server log
detail: The server log of a failed job now carries errorKind with the error class and code. The error text stays in the job run record.
-->
