---
"@cosmicdrift/kumiko-bundled-features": patch
---

With both api and mcp kinds the create form starts with the shortest default lifetime, so an mcp token under mcpTokenMaxDays no longer ends in a 422 with the preset value.

<!-- kumiko-changes
feature: personal-access-tokens
type: fix
title: The token form's start lifetime fits every offered kind
detail: With both api and mcp kinds the create form starts with the shortest default lifetime, so an mcp token under mcpTokenMaxDays no longer ends in a 422 with the preset value.
affects: create-form
migration: none
-->
