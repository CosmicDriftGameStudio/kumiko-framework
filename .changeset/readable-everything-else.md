---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-cli": patch
---

The remaining long files of the framework, the bundled features, the renderer, the guards and the tooling are split into files with one job each, and long functions read as named steps. Public imports, messages and behaviour stay the same.

<!-- kumiko-changes
feature: framework
type: improvement
title: API routes, SSE, boot validation, upgrade runner, jobs and search in files with one job each
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Edit screens, action forms, dashboards, charts, lists and navigation in files with one job each
-->

<!-- kumiko-changes
feature: guards
type: improvement
title: Guards share their search, baseline and reporting steps
-->

<!-- kumiko-changes
feature: feature-ast
type: improvement
title: Extractors read every pattern through the same few helpers
-->

<!-- kumiko-changes
feature: testing
type: improvement
title: Test stack, screenshot matrix and e2e helpers in files with one job each
-->
