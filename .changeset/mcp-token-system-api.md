---
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": minor
---

An `r.httpRoute` handler can run write and query handlers in-process with `deps.dispatch`, and the personal-access-tokens feature offers an in-process API for `mcp` tokens, so an app's own OAuth server can issue, re-key and revoke them without a user session. A route reaches system rights only through an explicit `systemDispatch: { reason, allow }` and only for the handlers it names.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: In-process API for MCP tokens and deps.dispatch for HTTP routes
detail: `deps.dispatch.write` and `deps.dispatch.query` run a handler through the normal pipeline as the tenant's system user (`{ as: "system", tenantId }`, only on a route with `systemDispatch` and only for the handlers in its `allow` list) or as the signed-in user (`{ as: "session" }`, only on `anonymous: false` routes). `PatSystemApi` (issue, rekey, revoke, isActive, findByRawToken) is built on it; the handlers are dispatchOnly and reachable only by the system role. `issue` appends `pat-issued`, `rekey` appends `pat-rekeyed` (running SSE connections end like after `pat-revoked`), and `revoke` touches MCP tokens only. `rekey`, `revoke` and `isActive` take the owning `userId` and treat a token of another user like an unknown one; `findByRawToken` answers `{ tokenId, userId }` or null.
affects: HttpRouteHandlerDeps
migration: Hand-built `HttpRouteHandlerDeps` in tests need a `dispatch` stub.
-->
