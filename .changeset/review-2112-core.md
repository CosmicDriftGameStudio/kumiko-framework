---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-types": patch
---

Review fixes in the framework core, personal access tokens and data retention.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: System API can pre-check, list unrevoked tokens and delete ended ones
detail: New `PatSystemApi.canIssue`, `unrevokedIds` and `deleteEnded`; `PatErrors` and `PAT_FIND_BY_RAW_TOKEN_MAX_LENGTH` are exported. `pat-issued` (version 2) carries kind, scopes and expiry, and issue and rekey events of one token share its stream.
migration: `PatSystemApi.isActive` is removed; call `unrevokedIds` with `{ userId, tokenIds }`. `unrevokedIds` keeps expired tokens, so it is no validity check. A `systemDispatch.allow` list names the new qualified names. Version 1 `pat-issued` events are upcast with `scopes` and `expiresAt` set to null.
affects: PatSystemApi, PatSystemIsActivePayload, PatSystemIsActiveResult
-->

<!-- kumiko-changes
feature: framework
type: fix
title: r.httpRoute bodies outside /api are limited
detail: Routes of `r.httpRoute` outside `/api` get the `maxRequestBytes` limit for every method (default 1 MiB) and answer 413 above it. New `readResponseCapped` in `@cosmicdrift/kumiko-framework/http`.
migration: A route that needs larger bodies has to move to an extra route with its own limit.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: A second job scheduler collision no longer fails the boot when the schedule is already there
detail: If the stored schedule has the same pattern, the collision is logged and the boot goes on.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: A delivery proof for security messages needs a stated reason
detail: A security message can carry codes or sign-in links that must not stay readable in a stored proof. Mandatory mails without them declare that on the catalog entry.
migration: Catalog entries of kind `security` with `proof` need `proof: { noCredentials: { reason: "why this mail carries no code and no sign-in link" } }`; boot fails otherwise.
affects: NotificationCatalogEntry
-->

<!-- kumiko-changes
feature: data-retention
type: fix
title: A slow failing purge backend no longer keeps one run busy for hours
detail: Row operations of one entity stop after one minute per run; the run then reports `time_budget_exhausted` for that entity. Rows that fail fast are paged past and no longer block the expired rows behind them; a backend that fails slowly can use up the minute before those rows are reached, and the next run starts from the beginning again. `runRetentionCleanup` accepts a `clock` for measuring that budget.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: selectMany offset, TenantDb.insertMany and job definition priority
detail: `SelectOptions.offset` pages in the database. `ctx.db.insertMany` applies the rules of `insertOne` and splits large inputs below the bind-parameter limit. `JobDefinition.priority` applies to every run, perTenant children included; `skip`, `replace` and the `maxPerTenant` count now see prioritized jobs. The `kumiko_job_queue_depth` metric has a new state `prioritized`; alerts on `waiting` should count it too.
migration: Hand-written `TenantDb` implementations need `insertMany`.
-->

<!-- kumiko-changes
feature: auth-foundation
type: improvement
title: credentialsChangedSince is exported
detail: `credentialsChangedSince(redis, userId, sinceMs)` from `@cosmicdrift/kumiko-bundled-features/auth-foundation` tells whether a user's password or MFA state changed since a moment. Features that issue their own grants use it to refuse one whose request began before that change.
-->

<!-- kumiko-changes
feature: auth-foundation
type: fix
title: A password or MFA change marks the moment before it revokes
detail: `revokeAllUserCredentials` now stamps the per-user "credentials changed" marker before the revokers run, not only after. A grant that commits after a revoker looked for it (an authorization code, a login in flight) carries an issue time from before the marker and is refused when redeemed.
-->
