---
"@cosmicdrift/kumiko-bundled-features": patch
---

A mail to a plain address that is withdrawn while `notify()` is still running is logged as `skipped` / `withdrawn` instead of `failed` / `channel_error`.

<!-- kumiko-changes
feature: delivery
type: fix
title: A withdrawn mail to a plain address is logged as withdrawn
-->
