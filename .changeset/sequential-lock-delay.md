---
"@cosmicdrift/kumiko-framework": patch
---

A sequential job waiting for its lock is now delayed in place instead of re-enqueued as a new job every 200 ms, so a long-held lock no longer fills Redis with completed handoff jobs.

<!-- kumiko-changes
feature: framework
type: fix
title: sequential jobs wait for their lock without piling up completed jobs
detail: A job with concurrency "sequential" that finds its lock taken is moved to delayed on the same BullMQ job and retried after 200 ms, instead of creating a new job per try. A lock held for hours no longer leaves tens of thousands of completed handoff jobs in Redis, and no attempt is spent while waiting.
-->
