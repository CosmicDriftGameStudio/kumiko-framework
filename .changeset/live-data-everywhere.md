---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": minor
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-testing": patch
---

Live updates need far fewer requests and reach read models that were left out: the signal carries the changed row for roles that read every row, projections and store tables announce themselves, bulk changes travel as a few signals, and public queries can push one finished answer to every visitor.

<!-- kumiko-changes
feature: live-updates
type: improvement
title: Projections, store tables and public pages update live
detail: `liveSources` on a query handler names the multi-stream projections (`feature:projection:name`) and store tables it reads; projections signal after their commit, code that writes a store table calls `ctx.services.liveSources.changed(name)`. The job run and failure lists of a tenant use it. `liveIfMounted` takes names of features the app may leave out. `sharedAnswer: true` publishes an anonymous query whose answer is the same for every visitor: the server computes it once per change and pushes it to `/api/sse?answers=<query>`, which a public page opens with its own `EventSource`.
-->

<!-- kumiko-changes
feature: live-updates
type: improvement
title: A change costs one or two requests instead of one per counter
detail: The live signal carries the changed row when the viewer's roles read every row of the entity, so a list swaps it without a request. Counters, totals and dashboard panels hit by the same signal reload in one batch, and an answer that did not change causes no re-render. Several events of one row in one dispatcher pass become one signal with the `eventType` of the newest, and up to 200 changed rows travel as one signal that names them in `ids`. The notification bell and the native app load nothing while hidden and catch up on return. `live: true` on a query that no signal can reach logs a warning in development.
-->

<!-- kumiko-changes
feature: cap-overview
type: improvement
title: Usage cards update live
detail: A cap names the entities and live sources its `usage` and `limit` read in `liveIfMounted`; open usage cards refetch when one of them or the tenant's tier changes. Without it a card refreshes on a tier change only.
-->

<!-- kumiko-changes
feature: live-updates
type: breaking
title: Live frames can stand for several events and several rows
detail: One frame on `/api/sse` may cover several events of one row (it carries the `eventType` of the newest), name 21 to 200 changed rows in `ids` instead of `id`, or name only the source (`source.changed`, no id). `useQuery` keeps the same `data` reference when a refetch brings an equal answer, so an effect on `data` no longer runs after it. Frames of entities behind a `parentRef` host record no longer carry an id or version, because no role is known to read every row. Screens and `live: true` queries handle all of this themselves.
affects: useLiveEvents, /api/sse, useQuery data reference
migration: An own `useLiveEvents` or `EventSource` listener reads `ids` as well as `id`, treats a frame without either as "anything may have changed", and does not wait for one event type such as `*.created`. Code that used an effect on `data` to notice a finished refetch uses the `refetch()` promise instead.
-->
