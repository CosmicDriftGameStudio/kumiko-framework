---
"@cosmicdrift/kumiko-guards": patch
---

`guard-raw-sql` no longer reports a `typeof raw.unsafe` check; calling or passing the runner is still reported.

<!-- kumiko-changes
feature: guards
type: fix
title: guard-raw-sql accepts a typeof check on the raw runner
detail: A type predicate such as `typeof value.unsafe === "function"` only asks whether the runner exists, so it is no raw SQL access. Seeds that narrow `ctx.db` this way no longer need a marker on the predicate line; the call itself is reported as before.
-->
