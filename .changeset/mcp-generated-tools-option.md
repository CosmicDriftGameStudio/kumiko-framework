---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-cli": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

`createMcpServerFeature({ generatedTools: false })` offers over MCP only what `queryAllowlist` and `writeAllowlist` name. An MCP token can no longer be created for a tenant where `mcp-server` is switched off.

<!-- kumiko-changes
feature: mcp-server
type: feat
title: MCP can be restricted to the allowlists, and no MCP token is created where MCP is off
detail: The new option generatedTools (default true) turns off the generated get, list, search and find-by tools; they are neither listed nor callable, and the tool name snapshot follows the same rule. Creating a token of kind mcp is refused with 422 mcp_not_enabled (before the password check) when mcp-server is mounted but it or audit is off for the tenant, instead of handing out a token the route answers with 403. Api tokens are unaffected.
migration: None. Set generatedTools to false to limit MCP to the allowlists.
-->
