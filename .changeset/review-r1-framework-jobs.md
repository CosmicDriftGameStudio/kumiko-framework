---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Review fixes for connector uploads, job logging, the search flush, the upgrade CLI, cron schedulers and file-ref purging. A connector upload that fails because the pipeline is broken answers 500 instead of `409 retry`, so a satellite no longer resends it forever. Job `warn`/`error` lines reach the pod log only up to the first colon.

<!-- kumiko-changes
feature: connectors
type: fix
title: Only a vanished upload answers 409 retry
detail: The connector upload route answers 409 retry only for the code upload_vanished (delivered and deleted again before the write). upload_not_prepared stays a 500 server_error. A late touch of an earlier accepted upload no longer clears a later quota refusal that was already recorded.
-->

<!-- kumiko-changes
feature: jobs
type: fix
title: Job pod log carries no free error text, scheduleCronJobs false sweeps old cron schedulers
detail: ctx.obs.log warn and error lines reach the pod log only up to the first colon; the full text stays in the run log. With scheduleCronJobs false the runner expects no cron scheduler ids, so a scheduler an earlier run left behind is swept as an orphan and no seen stamps are written for ids without a scheduler.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: Smaller review fixes in search flush, upgrade CLI and file-ref purge
detail: The search consumer logs every failed tenant flush after the first one instead of dropping it. kumiko-upgrade with an explicit --from equal to the installed canary no longer treats that release as handled. The holder search of purgeRowFileRefs keeps the exclusion of the purged row on every page.
-->
