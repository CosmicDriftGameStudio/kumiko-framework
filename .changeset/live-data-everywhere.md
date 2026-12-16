---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-testing": patch
---

Live updates need far fewer requests and reach read models that were left out: the signal carries the changed row for roles that read every row, projections and store tables announce themselves, bulk changes travel as a few signals, and public queries can push one finished answer to every visitor.

<!-- kumiko-changes
feature: live-updates
type: feature
title: Projections, store tables and public pages update live
detail: `liveSources` on a query handler names the multi-stream projections (`feature:projection:name`) and store tables it reads; projections signal after their commit, code that writes a store table calls `ctx.services.liveSources.changed(name)`. `liveIfMounted` takes names of features the app may leave out. `sharedAnswer: true` publishes an anonymous query whose answer is the same for every visitor: the server computes it once per change and pushes it to `/api/sse?answers=<query>`. The job run lists of a tenant use it.
-->

<!-- kumiko-changes
feature: live-updates
type: improvement
title: A change costs one or two requests instead of one per counter
detail: The live signal carries the changed row when the viewer's roles read every row of the entity, so a list swaps it without a request. Counters, totals and dashboard panels hit by the same signal reload in one batch, and an answer that did not change causes no re-render. Several events of one row in one dispatcher pass become one signal with the `eventType` of the newest, and up to 200 changed rows travel as one signal that names them in `ids`. An own `useLiveEvents` listener must therefore read `ids` as well as `id`, treat a frame without either (type `source.changed`) as "anything may have changed", and not wait for one particular event type such as `*.created`. The notification bell and the native app load nothing while hidden and catch up on return. `live: true` on a query that no signal can reach logs a warning in development.
-->
