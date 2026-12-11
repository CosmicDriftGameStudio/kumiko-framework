---
"@cosmicdrift/kumiko-renderer": patch
---

A native record page reloads when the form sheet above it closes.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native: a record page reloads when its form sheet closes
detail: A native projectionDetail page, and the page of one of its related lists, reloads when it is on top again after another page or a sheet covered it. Before, it kept showing the state from before the form was sent unless the screen declared `live`.
-->
