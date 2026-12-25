---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-oauth-server": patch
---

New recipe `mcp-sign-in`: the wiring that lets Claude sign a user in with OAuth instead of a pasted token.

<!-- kumiko-changes
feature: oauth-server
type: improvement
title: A tested recipe shows how Claude signs in to your app
detail: samples/recipes/mcp-sign-in lists the features to mount and proves sign-in, tenant isolation, omitted personal fields and revocation over HTTP. The README of the package now says that a client finds the sign-in only with `createMcpServerFeature({ oauth })` and `auth.publicOrigin`, and that clients other than Claude need their callback in `allowedRedirectUris`.
-->
