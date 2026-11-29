---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Renderer review fixes: facet counts follow the trash view, copy buttons use their own text keys and copy only text fields, a disabled button is wrapped only for a `disabledReason`, a drawer detail without a record id shows a record-not-found state, progress params must be strings or numbers, boot validation covers `amountIn` and fraction digits of list formats, highlighted bars fade without dimming their value labels, the one-line dashboard list shows `emptyLabel`, bundles in the user's language keep their order before the fallback language, and forgot-password and signup use a rate-limit text instead of the account-locked one.

<!-- kumiko-changes
feature: renderer
type: fix
title: Renderer review fixes for trash facets, copy buttons, disabled buttons, charts and dashboard lists
detail: Facet value counts ask for deleted rows only in the trash view. Copy buttons use the new keys kumiko.copy.copy and kumiko.copy.copied (locale packages updated) and a copyable detail field copies only text values. Button takes a disabledReason prop; a plain title on a disabled button is no longer wrapped. A list format with an unknown amountIn or invalid fraction digits fails boot. A new key auth.errors.rateLimitedRetry replaces accountLockedRetry on forgot-password and signup.
-->
