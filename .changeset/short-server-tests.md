---
"@cosmicdrift/kumiko-framework": patch
---

The server-side tests run the same checks from tables and shared helpers.

<!-- kumiko-changes
feature: framework
type: fix
title: The repeated-request test fails when a handler runs twice
detail: Test-only change; no server code behaves differently. The test compared two equal answers before, so it could not tell a cached answer from a second run. The other server-side tests are shorter and check the same.
-->
