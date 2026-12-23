---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

The boot checks for screens, fields, handlers, navigation and config settings, and the code that builds the registry, are split into files with one job each. Every check, its order and its message stay the same.

<!-- kumiko-changes
feature: framework
type: improvement
title: Boot checks and registry in files with one job each
-->

<!-- kumiko-changes
feature: framework
type: fix
title: The boot error for an unregistered edit handler in a related list column names the feature once
-->
