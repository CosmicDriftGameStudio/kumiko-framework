---
"@cosmicdrift/kumiko-bundled-features": patch
---

Mail delivery loads whichever of its files is imported first.

<!-- kumiko-changes
feature: delivery
type: fix
title: Mail delivery loads whichever of its files is imported first
detail: delivery and template-resolver imported each other through their index files. When a delivery file was loaded before the index, the start failed with "Cannot access … before initialization". The shared constants now come from a file without further imports.
-->
