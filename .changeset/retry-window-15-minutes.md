---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

A repeated `requestId` now gets the first result back for 15 minutes instead of 60 seconds. Handlers marked `returnsSecret` stay at 60 seconds.

Existing options: returnsSecret on a screen is no option an app sets; buildAppSchema derives it from the handler, so a form can tell which retry window the server keeps.

<!-- kumiko-changes
feature: framework
type: fix
title: A write can be safely repeated for 15 minutes
detail: IDEMPOTENCY_TTL_SECONDS is 900 instead of 60. A write handler whose answer holds a token, code, key or signed link declares returnsSecret true, then a batch containing it is cached for SECRET_RESULT_TTL_SECONDS (60). Set it on your own handlers that return such values, including handlers that pass one on from a nested dispatch. The generated API docs name the window per call. secretMint and actionForm screens of such a handler keep the plain network error text.
-->
