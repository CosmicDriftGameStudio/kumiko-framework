---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A rejected state transition shows a translated message instead of "unprocessable: invalid_transition".

<!-- kumiko-changes
feature: renderer
type: fix
title: Translated message for invalid state transitions
detail: The error key errors.invalidTransition now has a text in all bundled languages, on the web and natively.
-->
