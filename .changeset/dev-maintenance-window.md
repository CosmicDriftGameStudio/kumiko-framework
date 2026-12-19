---
"@cosmicdrift/kumiko-server-runtime": patch
---

The dev server follows `KUMIKO_MAINTENANCE_WINDOW` for its daily jobs, as production does.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: The dev server follows KUMIKO_MAINTENANCE_WINDOW
detail: `startDevJobRunners` ignored `KUMIKO_MAINTENANCE_WINDOW` and always scheduled `{ maintenance: true }` jobs for 03:00 UTC. It now reads the variable like the production entrypoints; unset keeps 03:00 UTC, an invalid value stops the start with the known message.
migration: None.
-->
