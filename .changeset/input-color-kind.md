---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

`Input` has a color kind that opens the system color picker on the web.

<!-- kumiko-changes
feature: renderer
type: improvement
title: `Input` has a color kind for picking a `#rrggbb` code
detail: `<Input kind="color">` opens the system color picker on the web and shows `fallback` while the value is not a six-digit code, so a custom screen needs no raw `<input type="color">`; native shows the color without a picker.
-->
