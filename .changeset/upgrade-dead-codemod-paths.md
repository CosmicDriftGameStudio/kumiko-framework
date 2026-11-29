---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-testing": patch
---

kumiko-upgrade no longer stops with "invalid codemod path" on apps older than 0.418: changelog entries whose codemod script was removed no longer carry a codemod path.

<!-- kumiko-changes
feature: framework
type: fix
title: kumiko-upgrade no longer aborts on removed codemods
detail: Changelog entries whose codemod script was deleted no longer carry a codemod path, so `kumiko-upgrade --apply` from an older marker runs through instead of stopping with "invalid codemod path". Breaking entries among them show up as manual steps. Nothing to do.
-->
