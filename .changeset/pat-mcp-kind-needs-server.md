---
"@cosmicdrift/kumiko-bundled-features": minor
---

The token form offers MCP only in apps that mount `mcp-server`. `kinds` of `createPersonalAccessTokensFeature` now defaults to `["api"]`.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: MCP tokens are offered only in apps that mount mcp-server
detail: `kinds` defaulted to both token kinds, so an app without `mcp-server` offered an MCP token that worked nowhere. The default is now `["api"]`. Boot fails with `personal-access-tokens/mcp-kind-without-server` when `kinds` contains "mcp" but `mcp-server` is not mounted, and with `personal-access-tokens/mcp-server-without-kind` when it is mounted but `kinds` leaves "mcp" out.
affects: createPersonalAccessTokensFeature, createMcpServerFeature, kinds
migration: An app that mounts `createMcpServerFeature` passes `kinds: ["api", "mcp"]` (or `["mcp"]`) to `createPersonalAccessTokensFeature`. Without `mcp-server` remove "mcp" from `kinds`; MCP tokens created there never worked and no longer resolve.
-->
