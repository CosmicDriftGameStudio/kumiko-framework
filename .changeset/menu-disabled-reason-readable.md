---
"@cosmicdrift/kumiko-renderer": patch
---

Row menus show the action icons and stand out from the page; disabled menu entries show their reason readable below the label.

<!-- kumiko-changes
feature: renderer
type: improvement
title: row menus show action icons, disabled entries show their reason readable below the label
detail: The row actions menu now renders each action's icon and gets a stronger shadow and a minimum width, so it reads as a menu on a white list. A disabled entry with a reason, in the row menu and in the header overflow menu, stacks the label (still dimmed) and the reason (full opacity, wrapping, at most 18rem wide) instead of dimming both in one line. Entries without a reason render as before. Nothing to do for apps.
-->
