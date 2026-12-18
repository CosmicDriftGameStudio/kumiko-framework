---
"@cosmicdrift/kumiko-renderer": patch
---

The toolbar of a list keeps its padding when its controls wrap onto a second line; before, they touched the page head and the table.

<!-- kumiko-changes
feature: renderer
type: fix
title: A wrapped list toolbar keeps its padding
detail: The desktop toolbar of a list that fills the page height had no vertical padding, so search, filters and buttons stuck to the page head and the column heads as soon as they needed two lines. One line looks as before.
-->
