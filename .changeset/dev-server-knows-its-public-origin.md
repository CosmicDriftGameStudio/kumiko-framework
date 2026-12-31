---
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

`runDevApp` takes `auth.publicOrigin`, so an app with MCP OAuth sign-in starts with `bun dev`.

<!-- kumiko-changes
feature: dev-server
type: fix
title: Apps with MCP sign-in start with bun dev
detail: The mcp-server feature with oauth needs auth.publicOrigin, which only runProdApp accepted, so bun dev stopped with an error. runDevApp now takes the same option. Unsubscribe links in development use it too.
-->
