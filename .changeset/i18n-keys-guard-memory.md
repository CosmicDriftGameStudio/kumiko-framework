---
"@cosmicdrift/kumiko-guards": patch
---

The i18n keys guard no longer loads the installed `@cosmicdrift` packages as one TypeScript program, so it needs a fraction of the memory and time, and it now also finds keys that compiled packages import from a sibling file.

<!-- kumiko-changes
feature: guards
type: fix
title: i18n keys guard reads installed packages without a TypeScript program
detail: When an app used a key it does not define itself, the guard loaded every installed @cosmicdrift source file as one TypeScript program (several gigabytes, enough to kill a 3 GiB CI runner). It now parses only files that can define keys, one by one, and resolves `keys: <identifier>` syntactically through relative imports and re-exports. Keys that compiled packages import from a sibling file are found as well.
-->
