---
"@cosmicdrift/kumiko-framework": patch
---

Two job runners that clean up the same orphaned cron scheduler no longer leave its "seen" entry behind in Redis.

<!-- kumiko-changes
feature: framework
type: fix
title: Orphaned cron schedulers leave no stale entry behind
detail: A runner stamps a foreign scheduler it has not seen before. When a second runner removed that scheduler between the listing and the stamp, the stamp was written for a scheduler that no longer existed and nothing removed it again. The stamp is now written only while the scheduler is still listed and has no stamp yet. No job ran wrongly because of this.
-->
