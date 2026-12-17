---
"@cosmicdrift/kumiko-renderer": patch
---

Native Android lists: the search icon, the typed text and the placeholder take the theme's colors, so they are readable in dark mode.

<!-- kumiko-changes
feature: renderer
type: fix
title: The Android search field takes the theme's colors
detail: The search field in the Android header had no colors of its own, so the system drew the icon in a grey that fades on a dark bar. Icon and text now use the foreground color, the placeholder the muted one. iPhone is unchanged.
migration: None.
-->
