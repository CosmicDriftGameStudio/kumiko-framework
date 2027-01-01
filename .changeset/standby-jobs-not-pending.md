---
"@cosmicdrift/kumiko-framework": patch
---

A job that only waits for a point in time no longer counts as pending work.

<!-- kumiko-changes
feature: framework
type: improvement
title: Standby jobs do not block draining
detail: A delayed job whose id starts with `STANDBY_JOB_ID_PREFIX` is left out of `countPendingJobs`, so `stack.drainJobs()` does not wait for a job that is only due later.
-->
