---
"@cosmicdrift/kumiko-guards": minor
---

The complexity guard reports a function from 25 branches on instead of 15. The hard cap of 40 is unchanged. The lower limit made code longer: functions were split into helpers with a single caller just to stay below it.

<!-- kumiko-changes
feature: guards
type: breaking
title: Complexity guard reports from 25 branches on, the hard cap of 40 stays
affects: all
migration: Run `kumiko-guards guards --write-baseline --guard="Complexity Check"` once on the bump, and delete the `complexity-budget` markers that the unused-ignore-tags guard then reports.
-->
