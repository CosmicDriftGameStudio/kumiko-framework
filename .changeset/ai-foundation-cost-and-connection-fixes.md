---
"@cosmicdrift/kumiko-ai-foundation": patch
---

AI cost, metering and connection fixes: a call with unknown usage is counted as unpriced instead of $0, aborted calls are not sent or billed, and an own connection without a model reports the model the call would really use.

<!-- kumiko-changes
feature: ai-foundation
type: fix
title: Unknown AI call cost is "without price" instead of $0
detail: A failed or cut-off call without known usage now counts in "calls without a price"; only a call that never left the server costs 0. Already aborted streaming calls are no longer sent. Streamed non-ASCII output is estimated like input, and reasoning tokens of aborted streams are kept. A stream cancelled after [DONE] is recorded as complete. The audio size floor assumes up to 288 kB/s for WAV/FLAC and 40 kB/s for compressed audio, so large recordings book fewer minimum seconds than before. A transcription reservation released while still being made is now returned.
affects: cost overview, monthly budgets
-->

<!-- kumiko-changes
feature: ai-foundation
type: fix
title: Model picker matches the real call; no credentials in connection descriptions
detail: Model capabilities of an own connection without a model now follow the adapter default (nothing for OpenAI and compatible servers) instead of the tenant's standard model. The connection option list shows a compatible server's address without user name and password.
affects: model and connection selection
-->
