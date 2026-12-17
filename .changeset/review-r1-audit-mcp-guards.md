---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

The daily MCP row counter is always seeded from the access log when it is created, even if it expires between the check and the reservation. The token access query marks a name search that stopped after 20 token pages with `searchTruncated`. String sorts that fed serialized output use `compareByCodepoint`.

<!-- kumiko-changes
feature: mcp-server
type: fix
title: Token read budget survives an expired counter, token search reports truncation
detail: The MCP token read budget seeds a recreated counter from the access log, so an expiring key no longer opens a short window above the budget. Token access search returns `searchTruncated: true` when it stopped after its page limit.
-->
