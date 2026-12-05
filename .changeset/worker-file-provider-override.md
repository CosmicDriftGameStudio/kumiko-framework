---
"@cosmicdrift/kumiko-server-runtime": patch
---

runWorkerApp and runBootstrap pass appOverrides to the boot validator, so a file provider chosen there satisfies file-storage/provider-env-missing.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: Worker boot accepts a file provider set through appOverrides
detail: runWorkerApp and runBootstrap no longer abort the boot-mode validation with file-storage/provider-env-missing when appOverrides sets file-foundation:config:provider, as runProdApp and runDevApp already allowed.
-->
