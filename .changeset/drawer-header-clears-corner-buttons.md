---
"@cosmicdrift/kumiko-renderer": patch
---

A long drawer title no longer runs under the close and maximize buttons in the top right corner.

<!-- kumiko-changes
feature: renderer
type: fix
title: Drawer header keeps clear of its corner buttons
detail: The drawer header reserves room for the close and maximize buttons, and a resizable drawer with showCloseButton={false} puts its maximize button into the free corner.
-->
