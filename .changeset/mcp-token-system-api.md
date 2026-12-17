---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

An `r.httpRoute` handler can run write and query handlers in-process with `deps.dispatch`, and the personal-access-tokens feature offers an in-process API for `mcp` tokens, so an app's own OAuth server can issue, re-key and revoke them without a user session.

<!-- kumiko-changes
feature: personal-access-tokens
type: feat
title: In-process API for MCP tokens and deps.dispatch for HTTP routes
detail: `deps.dispatch.write` and `deps.dispatch.query` run a handler through the normal pipeline as the tenant's system user (`{ as: "system", tenantId }`) or as the signed-in user (`{ as: "session" }`, only on `anonymous: false` routes). `PatSystemApi` (issue, rekey, revoke, isActive, findByRawToken) is built on it; the handlers are dispatchOnly and reachable only by the system role. The token table gets a nullable `meta` column that the token lists show next to the name.
migration: Apps with their own migrations add the nullable `meta` text column (max 200) to `store_api_tokens`.
-->
