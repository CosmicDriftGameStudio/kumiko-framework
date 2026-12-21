---
"@cosmicdrift/kumiko-bundled-features": patch
---

The MCP server now reports `destructiveHint` on every tool: `false` for read-only tools, `true` for write tools. Before, read-only tools left it out, and the OpenAI plugin portal refuses to submit a plugin when any tool leaves the hint unset.

<!-- kumiko-changes
feature: mcp-server
type: fix
title: MCP tools always report destructiveHint
detail: `tools/list` listed `destructiveHint` only on write tools. Read-only tools now carry `destructiveHint: false`, so clients and the OpenAI plugin portal that need an explicit value accept them. Clients that read the hint only on write tools see no difference.
migration: None.
-->
