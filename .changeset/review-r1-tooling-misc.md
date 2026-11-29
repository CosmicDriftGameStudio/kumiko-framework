---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-document-designer": patch
---

Review fixes in tooling: the security-baseline-stack codemod reads `runProdApp` options from the AST, a CSV that quotes `%PDF-` in a cell is accepted again, and one shared helper collapses line breaks.

<!-- kumiko-changes
feature: framework
type: fix
title: CSV uploads quoting %PDF- in a cell are accepted again
detail: The text-format check for aliased extensions such as csv counts a PDF header only at byte 0, as before the 1024-byte header search. A real PDF renamed to .csv is still refused as a binary format.
-->

<!-- kumiko-changes
feature: feature-ast
type: fix
title: security-baseline-stack codemod checks the runProdApp options object
detail: The codemod parses bin/main.ts and looks for kmsMode, kms, allowPlaintextPii or a kmsWiring spread, and for rateLimit false, inside the options object of runProdApp calls. Comments, other objects and type annotations no longer count as KMS wiring, and runProdApp options that are not an object literal are reported as manual.
-->

<!-- kumiko-changes
feature: types
type: improvement
title: collapseLineBreaks in @cosmicdrift/kumiko-types/collapse-line-breaks
detail: One helper replaces six hand-written line-break regexes in env dry-run, upgrade-cli, the template resolver, the API docs markdown and the document designer. A lone carriage return now counts as a line break there too, so a description cannot end the `#` comment in the dry-run output.
-->
