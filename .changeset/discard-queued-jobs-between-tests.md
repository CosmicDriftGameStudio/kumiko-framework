---
"@cosmicdrift/kumiko-framework": patch
---

New `discardQueuedJobs` helper in `@cosmicdrift/kumiko-framework/jobs` empties the waiting and delayed jobs of a runner's lane queues while keeping its cron schedules, so one test's parked job no longer holds up the next test.

<!-- kumiko-changes
feature: jobs
type: feat
title: discardQueuedJobs empties lane queues between tests
detail: A test that schedules a delayed job left it in the BullMQ queue, outside the per-test Redis namespace, and the next test's job drain waited for it. discardQueuedJobs waits until no job runs, then drops waiting and delayed jobs of both lanes and keeps the cron schedules.
migration: None.
-->
