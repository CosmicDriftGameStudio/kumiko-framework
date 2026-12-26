---
"@cosmicdrift/kumiko-renderer": patch
---

The sidebar search field no longer counts entries inside groups that are collapsed by default, and the selected entry no longer lands under the faded scroll edge.

<!-- kumiko-changes
feature: renderer
type: fix
title: The menu search field depends on the entries shown, not on those folded away
detail: Children of a node with `collapsedByDefault` no longer count towards the length that brings the search field. A provider node anywhere in the menu still brings it.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: The selected menu entry scrolls clear of the faded edge
detail: The sidebar scroller reserves the height of the edge fade as scroll padding, so scrolling the selected entry into view leaves it fully visible.
-->
