---
"create-kumiko-app": patch
"@cosmicdrift/kumiko-framework": patch
---

Boot and repo-scan tests no longer depend on machine load.

<!-- kumiko-changes
feature: framework
type: improvement
title: Boot and repo-scan tests run without depending on machine load
detail: The scaffold boot tests scaffold once per file and keep one real bin/main.ts start for the boot and production-KMS contract; the env-contract cases run in-process. The env-composition dry-run tests keep two real starts and check the rest in-process, capturing every console and stdio stream for the no-value-leak check. The unscoped stream primitives guard test pre-filters files with git grep. No change to shipped code.
-->
