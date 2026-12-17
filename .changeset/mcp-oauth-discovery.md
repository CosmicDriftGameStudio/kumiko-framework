---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`createMcpServerFeature({ oauth })` makes `/api/mcp` discoverable for MCP clients that sign in with OAuth: the app serves the protected resource metadata (RFC 9728) under `/.well-known/oauth-protected-resource` and every 401 on the route carries `WWW-Authenticate: Bearer resource_metadata="..."`. MCP tools now list a `title`, and write tools carry `destructiveHint: true`.

<!-- kumiko-changes
feature: mcp-server
type: improvement
title: MCP route announces its authorization server, tools carry title and destructiveHint
detail: The new option oauth (authorizationServers, scopesSupported, resourceDocumentation) serves the protected resource metadata document at /.well-known/oauth-protected-resource and /.well-known/oauth-protected-resource/api/mcp and adds WWW-Authenticate with resource_metadata (and scope) to every 401 of /api/mcp. It needs auth.publicOrigin; the app refuses to start without it. Without the option nothing changes. tools/list now gives every tool a title (the tool name made readable) and every write tool destructiveHint true.
-->
