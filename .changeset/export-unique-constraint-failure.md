---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`isUniqueConstraintFailure(failure, constraintName)` is now exported from `@cosmicdrift/kumiko-framework/errors`.

<!-- kumiko-changes
feature: framework
type: improvement
title: isUniqueConstraintFailure exported from the errors entry point
detail: Apps can recognise a WriteFailure caused by a named unique index and implement create, on unique violation read the existing row, then update, without string-matching error details. Bundled features use the same predicate.
-->
