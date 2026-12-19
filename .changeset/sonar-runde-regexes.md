---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-renderer": patch
---

Pattern matches that could take quadratic time on long input now run in linear time; what they match is unchanged.

<!-- kumiko-changes
feature: framework
type: improvement
title: Linear-time patterns for email shape, heading ids and guard scans
detail: The email shape check, the handbook heading ids, the native web address and the source scans of the native-parity and raw-SQL guards no longer backtrack on long input. Accepted and rejected values are the same as before.
migration: None.
-->
