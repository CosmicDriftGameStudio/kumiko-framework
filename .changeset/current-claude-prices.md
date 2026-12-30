---
"@cosmicdrift/kumiko-ai-foundation": patch
---

Calls to the current Claude models get a cost instead of an empty column.

<!-- kumiko-changes
feature: ai-foundation
type: fix
title: The price table knows the current Claude models
detail: Calls to claude-opus-5-6, claude-sonnet-5-6, claude-fable-5-2, claude-opus-5, claude-opus-4-8 and claude-fable-5 were stored without a cost, so the AI calls screen showed nothing and spending looked lower than it was. claude-haiku-5-5 stays without a price, because its rate depends on the length of each prompt.
-->
