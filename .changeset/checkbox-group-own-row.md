---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A multiSelect shown as checkboxes takes its own form row, so the fields next to it stay on one line. "Select all" only appears with two or more options. The token form shows the lifetime next to the name.

<!-- kumiko-changes
feature: renderer
type: fix
title: A checkbox group takes its own form row
detail: A multiSelect with `display: "checkboxes"` sat in an input-wide cell of the field flow. It is taller than an input, so its bottom-aligned neighbours dropped out of line and its labels wrapped. It now spans the row, its "Select all" button keeps its own width and is left out when there is only one option.
migration: None.
-->
