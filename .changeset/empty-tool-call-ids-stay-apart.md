---
"@cosmicdrift/kumiko-ai-provider-openai-compat": patch
---

Several streamed tool calls with an empty id in one chunk no longer merge.

<!-- kumiko-changes
feature: ai-provider-openai-compat
type: fix
title: Tool calls with empty ids in one chunk stay separate
detail: A streamed tool call id that is an empty string counts as absent, so servers that send it without an index no longer merge several calls of one chunk, and a fragment with an empty id continues the running call.
-->
