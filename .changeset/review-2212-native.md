---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native apps: an aborted or timed-out send no longer counts as missing network, and an outbox entry that gave up says to send it again. In the iPhone system look an email, phone or reference row stays although the header repeats its value. A symbol column reads as text wherever no symbol is drawn. Long value labels leave room for the value.

<!-- kumiko-changes
feature: renderer
type: fix
title: Cut-off sends no longer block the outbox, and native rows keep what they can do
detail: `outboxOutcomeOfError` returns `cutOff` for aborted and timed-out dispatcher calls (`buildNetworkError` sets `details.timedOut`); new i18n key `kumiko.native.outbox.error.gaveUp`. Contact and reference rows stay on the iPhone record page. `cardColumnRoles` keeps the `cardSymbol` column in `meta`. `NativeMailRow` follows its place in a `NativeGroup`; `useScreenBar` `titleMode: "inline"` works without a title.
migration: None.
-->
