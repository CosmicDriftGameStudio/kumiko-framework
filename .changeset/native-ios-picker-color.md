---
"@cosmicdrift/kumiko-renderer": patch
---

The date and time picker on iPhone uses the brand color when the app theme sets `nativeLook: "brand"`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: The iPhone date picker follows the brand look
detail: With nativeLook "brand", buttons already had the brand color while the chosen day in the system calendar stayed blue. The picker now receives the primary color of the theme.
migration: None. Without nativeLook "brand" the picker keeps the color of the system.
-->