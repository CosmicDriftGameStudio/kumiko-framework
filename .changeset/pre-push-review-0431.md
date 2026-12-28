---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-ai-provider-openai-compat": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-ai-agent": patch
---

Erased data reads as "Deleted" in dashboard lists and app rows, a form keeps its input when the reload after undo fails, and streamed tool calls without an index stay apart.

<!-- kumiko-changes
feature: renderer
type: fix
title: Erased data in dashboard lists and app rows, input after a failed reload
detail: Hint sentences, reasons, badges, contact and phone texts show "Deleted" instead of the internal marker. When the record cannot be loaded again after undo, typed input stays; an untouched form shows the error. A dictation that breaks off goes into the input but is never sent by itself, even with auto-send on. Parallel tool calls of an OpenAI-compatible server that omits the index no longer mix their arguments. The generated API reference lists each overload once.
-->
