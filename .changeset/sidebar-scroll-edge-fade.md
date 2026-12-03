---
"@cosmicdrift/kumiko-renderer": patch
---

The sidebar navigation fades only the edge that hides content: no fade without overflow, and none at the bottom once scrolled to the end.

<!-- kumiko-changes
feature: renderer
type: fix
title: Sidebar navigation fades only where content is hidden
detail: SidebarContent no longer carries a fixed bottom mask. The shared useScrollEdgeFade hook (also used by tab strips) masks the top edge when scrolled down and the bottom edge while more content follows, so the last entry is never cut off at the end of the list.
-->
