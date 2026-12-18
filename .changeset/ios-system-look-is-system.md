---
"@cosmicdrift/kumiko-renderer": patch
---

On iOS, `nativeLook: "system"` now means the system font and the system colors; only the tint comes from the app. The navigation bar has no background of its own, and bar buttons always take the tint.

<!-- kumiko-changes
feature: renderer
type: improvement
title: iOS "system" look uses SF Pro and system colors
detail: Until now the system look took the app theme's fonts and neutral colors (serif, beige), so it looked like the app, not like iOS. It now uses the system font and the iOS grouped palette (#F2F2F7 with white cells, true black with #1C1C1E in dark mode, system red, orange and green); the app contributes the tint and the radius. The navigation bar on iOS has no background of its own so the scroll-edge effect of iOS 26 applies, and prominent bar buttons carry the tint in every look. `nativeLook: "brand"` and Android are unchanged.
migration: An iOS app that wants its fonts and neutral colors back sets `nativeLook: "brand"` in its AppTheme.
-->
