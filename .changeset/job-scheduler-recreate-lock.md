---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Two job runners with different wake flags no longer remove a cron scheduler they re-create in the same tick.

<!-- kumiko-changes
feature: jobs
type: fix
title: Concurrent cron scheduler re-create no longer loses the cron
detail: When a cron scheduler went missing, two runners with different `wakesSleepingApp` flags could re-create it in the same tick and each yield to the other's id, leaving no scheduler. The re-create now takes a short Redis lock per lane and job name; only the holder re-creates and the other runner sees the scheduler on its next tick.
-->
