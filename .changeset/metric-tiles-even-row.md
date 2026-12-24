---
"@cosmicdrift/kumiko-renderer": patch
---

The key-figure tiles of a record page share one height and one width per row, and a figure without a value shows "—" instead of an empty tile.

<!-- kumiko-changes
feature: renderer
type: fix
title: Key-figure tiles line up and never stay empty
detail: On a `projectionDetail` with `mobileSummary` or a metric with `hideOnNarrow`, the wrapped tiles were shorter and narrower than their neighbours; a tile with `navigate` could be shorter as well. All tiles of a row now share height and width. A metric whose record field is empty shows the same dash as an empty field of the page.
migration: None.
-->
