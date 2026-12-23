---
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-framework": patch
---

The dev server runs the jobs of an app without the `jobs` feature.

<!-- kumiko-changes
feature: framework
type: fix
title: The dev server runs jobs without the jobs feature
detail: `runDevApp` started no job runner when the app lacked the `jobs` feature, so queued mail stayed `queued` and scheduled jobs never ran. Production always ran them; the feature only adds the run log. Dev now does the same.
migration: None. Scheduled jobs of such an app now also run in the dev server.
-->
