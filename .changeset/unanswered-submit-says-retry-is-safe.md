---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A form submit that got no answer from the server shows its own message (`dispatcher.errors.submit-unanswered`) instead of the network error. Apps that override `dispatcher.errors.network` override this key too.

<!-- kumiko-changes
feature: renderer
type: fix
title: A form submit without an answer says how to send it again safely
detail: The message was the plain network error, so nobody could tell whether the entry had arrived. It now says it may have arrived and that sending it again unchanged from the same form within 15 minutes does not save it twice.
-->
