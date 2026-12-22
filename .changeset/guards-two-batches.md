---
"@cosmicdrift/kumiko-guards": patch
---

`kumiko-guards guards` needs less memory and time: the guards that use the type checker run in a project of their own, and the Handler Definitions guard no longer wraps every token of every file.

<!-- kumiko-changes
feature: guards
type: improvement
title: kumiko-guards guards needs less memory and time in large repos
detail: The guards that ask the type checker now run first, in a ts-morph project of their own. The project is dropped before the remaining guards run in a fresh one, so the memory of the type checker no longer adds up with the rest of the run. The Handler Definitions guard looks up functions by kind instead of walking every token, which took several gigabytes in a large app. Findings, flags and exit code stay the same. The order of the result lines changes, the check for unused kumiko-lint-ignore markers prints one line per batch, and the banner no longer prints the number of project files.
-->
