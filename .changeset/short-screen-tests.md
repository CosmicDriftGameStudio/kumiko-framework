---
"@cosmicdrift/kumiko-renderer": patch
---

The screen tests run the same checks from tables and shared builders.

<!-- kumiko-changes
feature: renderer
type: fix
title: Seven screen tests that could not fail now can
detail: Test-only change; no component behaves differently. The tests looked before the answer had arrived or at something that could never appear. The rest of the web and native tests is shorter and checks the same.
-->
