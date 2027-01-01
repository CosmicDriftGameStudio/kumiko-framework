---
"@cosmicdrift/kumiko-ai-provider-openai-compat": patch
---

Streamed tool calls with an empty id no longer merge.

<!-- kumiko-changes
feature: ai-provider-openai-compat
type: fix
title: Parallel tool calls with empty ids stay separate
detail: A streamed tool call id that is an empty string counts as absent, so servers that send it without an index no longer merge parallel calls.
-->
