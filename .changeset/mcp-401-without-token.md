---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`POST /api/mcp` without any credentials answers 401 (with the OAuth `WWW-Authenticate` challenge when `oauth` is set) instead of 403 or 400, so MCP clients start their sign-in; this also holds with `anonymousAccess` and no resolvable tenant, where `GET /api/mcp` without a token is 401 instead of 405. A worker process no longer fails to boot when `mcp-server` has `oauth` set and the app gives the worker no `auth.publicOrigin`.

<!-- kumiko-changes
feature: mcp-server
type: fix
title: MCP without a token answers 401, and workers boot with MCP OAuth
detail: With `anonymousAccess` on, a call to `/api/mcp` without a token became an anonymous user and got 403 (or 400 `tenant_required` without a resolvable tenant) without `WWW-Authenticate`, so clients such as Claude never started the OAuth sign-in. `/api/mcp` is now a session-required path: 401 `missing_token` with the challenge, before any tenant resolution (also for GET); a cookie or JWT session without a token stays 403. The worker lane builds its server without `auth` and answers no MCP requests, so the OAuth discovery is not mounted there; before, `oauth` made the worker fail at boot with "needs the app's public URL".
migration: None.
-->
