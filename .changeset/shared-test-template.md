---
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-framework": patch
---

Large integration runs migrate one template database for the whole app, and test stacks ask the database less often while pushing projection tables and draining jobs.

<!-- kumiko-changes
feature: testing
type: improvement
title: Large integration runs share one template database per app
detail: When `kumiko-testing integration` runs 20 files or more in an app with a `kumiko/migrations/.snapshot.json`, test stacks whose tables are identical to those in that snapshot clone one template with the whole app schema, including the file tables. Such a stack therefore also holds tables of features it did not mount. Stacks with their own or differing tables, `entityTables: false` and smaller runs behave as before. `pushEntityProjectionTables` reads the live schema once, and `drainJobs` reads all consumer states in one query. No change is needed.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: A time zone is validated once per process
detail: `isValidIanaTimeZone` remembers names it has confirmed instead of building an `Intl.DateTimeFormat` on every handler call. Unknown and miscased names are still rejected each time. No change is needed.
-->
