---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The signed-in devices list reads like the device list in iPhone Settings: a grey device symbol, the device name, and "Last active" beneath, with "This device" on your own session. A list column can pick the row symbol with `cardSymbol`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Device list in the iPhone system look
detail: A list column can set `cardSymbol`, a map from the column's value to a symbol key; iPhone rows without `brandLook` draw it grey left of the title and keep the column out of the row's lines. New symbol keys `iphone`, `ipad` and `laptopcomputer`. The own-sessions list (`sessions.mine`) uses it with the operating system and shows "Last active" and "This device" instead of the address; the query returns the flat fields `os` and `thisDevice`. Android, web and `brandLook` apps draw no symbol.
migration: None.
-->
