---
"@cosmicdrift/kumiko-bundled-features": patch
---

The input schemas an AI agent reads no longer carry `$schema` or the long patterns that only repeat the formats `uuid` and `date`. The generated API docs keep the full schemas.

<!-- kumiko-changes
feature: agent-tools
type: improvement
title: Tool schemas for AI agents are shorter
detail: The agent manifest, the assistant's tools and the MCP tool list drop `$schema` and the patterns next to the formats `uuid` and `date`. Every other pattern stays, also the one of `date-time`, because it says whether an offset is accepted. Handlers validate the input as before, and the generated API docs keep the full schemas.
-->
