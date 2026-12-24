---
"@cosmicdrift/kumiko-renderer": patch
---

A drawer, floating panel, table column or sidebar panel that closes while it is being dragged no longer leaves text selection disabled on the whole page.

<!-- kumiko-changes
feature: renderer
type: fix
title: Closing a panel during a drag no longer disables text selection
detail: Dragging disables text selection on the page until the pointer is released. When the dragged element was removed first (a drawer closed with Escape, a navigation), the release never reached it and no text on the page could be selected until the next drag. The sidebar panel also kept its resize cursor.
migration: None.
-->
