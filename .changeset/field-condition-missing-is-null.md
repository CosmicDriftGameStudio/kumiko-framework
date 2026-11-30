---
"@cosmicdrift/kumiko-framework": patch
---

A missing field now counts as null in field conditions: eq null is true, ne null and notIn [null, ""] are false.

<!-- kumiko-changes
feature: framework
type: fix
title: Field conditions treat a missing field as null
detail: evalFieldCondition reads a field absent from the values as null, so notIn [null, ""] and ne null are false and eq null is true for it. Behavior change: eq null and ne null used to treat a missing field as not-null. Applies to visibleWhen, readOnlyWhen, requiredWhen (server write path) and lockedWhen.
-->
