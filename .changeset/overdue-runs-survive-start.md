---
"@cosmicdrift/kumiko-framework": patch
---

Cron and maintenance runs that fell due while the app was down or asleep now run after the start.

<!-- kumiko-changes
feature: framework
type: fix
title: Overdue cron runs are no longer lost at start
detail: Re-creating a job scheduler at start dropped its overdue run unless the worker had already picked it up. A scheduler with an unchanged schedule and a waiting overdue run is now left as it is; the worker plans the next run.
-->
