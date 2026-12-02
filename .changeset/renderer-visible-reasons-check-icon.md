---
"@cosmicdrift/kumiko-renderer": patch
---

Disabled header actions show their reason as a visible line, and selected chips use the check icon instead of a text glyph.

<!-- kumiko-changes
feature: renderer
type: fix
title: Visible disabled reasons on header actions, check icon on chips
detail: Header action buttons print their disabledReason under the button (still aria-describedby), and selected chips render the check icon from the icon set.
-->
