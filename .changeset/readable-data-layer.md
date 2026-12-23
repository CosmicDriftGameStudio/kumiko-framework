---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

The write path of the event store executor, its search, the PII backfill, the job runner, the event dispatcher, the file routes, the migration runner and the config resolver are split into files with one job each. Behaviour stays the same.

<!-- kumiko-changes
feature: framework
type: improvement
title: Data layer, jobs, dispatcher, migrations and file routes in files with one job each
-->
