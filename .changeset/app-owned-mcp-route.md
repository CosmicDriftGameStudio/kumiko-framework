---
"@cosmicdrift/kumiko-framework": patch
---

An app without the MCP server feature can serve its own `/api/mcp` again, also without a token. Apps that mount the MCP server still answer a call without a token with `401 missing_token`.

<!-- kumiko-changes
feature: framework
type: fix
title: An app without the MCP server feature can serve its own /api/mcp again
detail: Since the change that made the framework answer a tokenless call on `/api/mcp` with 401, the rule also applied to apps that do not mount `mcp-server` and serve their own route there, so their anonymous callers got `401 missing_token`. The rule now applies only when the framework mounts its MCP route. Apps with `mcp-server` behave as before and no change is needed.
-->
