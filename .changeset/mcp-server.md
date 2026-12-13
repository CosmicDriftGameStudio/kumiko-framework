---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-cli": patch
"@cosmicdrift/kumiko-types": patch
---

Every Kumiko app can be an MCP server at `/api/mcp`.

<!-- kumiko-changes
feature: mcp-server
type: improvement
title: Every Kumiko app can be an MCP server at `/api/mcp`
detail: Mount `createMcpServerFeature()` and external agents (Claude, Claude Code, n8n) call your handlers as MCP tools with a personal access token. Only low-risk queries and allowlisted proposal writes are exposed, filtered by token scopes; tool names are a checked contract. List handlers take a new `changedSince` filter for reading changes.
-->
