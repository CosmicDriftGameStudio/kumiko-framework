---
"@cosmicdrift/kumiko-renderer": patch
---

Tab strip: rounded inset focus ring, hover wash and a sliding active underline.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Tab strip gets a rounded focus ring, hover wash and a sliding underline
detail: The default tab strip no longer leaves a square, clipped ring on a tab after a mouse click (Radix focuses the trigger from script, which Chromium treated as keyboard focus). Tabs get a soft hover background and a rounded inset focus ring for keyboard use only, and the active underline glides to the newly selected tab (not on resize or count loads, and disabled under reduced motion).
-->
