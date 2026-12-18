---
"@cosmicdrift/kumiko-framework": patch
---

Two job runners starting at the same moment no longer fail when both create the same cron scheduler. A job-ID collision is retried once after a second, which resolves a slot that is due now; a second collision still throws.

<!-- kumiko-changes
feature: framework
type: fix
title: Concurrent job runners no longer collide on scheduler start
detail: When an API and a worker, or several worker replicas, start together and upsert the same cron scheduler, BullMQ rejected the second upsert with a job-ID collision and the runner start threw. The upsert is now retried once after a second, which resolves a slot that is due now. A second collision, for a slot further out, still throws.
-->
