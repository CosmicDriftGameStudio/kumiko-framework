---
"@cosmicdrift/kumiko-framework": patch
---

Event consumers with skipApplyErrors hold events newer than the deployed code, and the rebuild reports its fenced re-replay.

<!-- kumiko-changes
feature: event-dispatcher
type: fix
title: Events newer than this release are held, not skipped
detail: A consumer with errorPolicy.skipApplyErrors used to skip an event of a newer schema version (EventVersionAheadError) and lose it until a rebuild. It now waits on that event without burning an attempt, like every other consumer, and logs and counts it on each retry.
-->

<!-- kumiko-changes
feature: projection-rebuild
type: improvement
title: Metric for the fenced re-replay of a rebuild
detail: kumiko_projection_rebuild_rereplays_total (label projection) counts rebuilds that found an event committed late below the cursor and replayed the whole log under the fence. A steady increase points at long-running writers on the source events.
-->

<!-- kumiko-changes
feature: dispatcher
type: fix
title: The once-per-target warning for post-commit writes is bounded
detail: ctx.dispatch.write in an afterCommit hook warns once per handler and target; the set of already warned pairs now restarts at 1000 entries instead of growing for the life of the process.
-->

<!-- kumiko-changes
feature: es-ops
type: fix
title: A long seed keeps its lock past the idle-in-transaction limit
detail: The pool that holds the seed lock and the rebuild lock lifted only statement_timeout. A seed or rebuild step running longer than idleInTransactionSessionTimeoutMs lost its lock session, so a second replica could start the same seed. That pool now lifts idle_in_transaction_session_timeout as well.
-->
