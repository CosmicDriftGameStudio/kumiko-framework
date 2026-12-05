---
"@cosmicdrift/kumiko-framework": patch
---

The boot check of list `sortOptions` against the query's `sort` enum also sees through `.catch()`, so `z.enum([...]).optional().catch(undefined)` no longer disables the check.

<!-- kumiko-changes
feature: framework
type: fix
title: sortOptions check sees through catch on the sort schema
detail: The boot validator unwrapped optional, nullable and default around the sort and sortDirection schema but not catch, so a query schema like sort z.enum([...]).optional().catch(undefined) silently skipped the sortOptions check and the derived server sort fields. catch is unwrapped now; an option the enum does not accept fails boot as it does without catch.
-->
