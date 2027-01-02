---
"@cosmicdrift/kumiko-renderer": patch
---

A row's detail page on the phone leaves out empty `hideOnNarrow` columns.

<!-- kumiko-changes
feature: renderer
type: fix
title: No empty lines for secondary columns on a row's detail page
detail: A column with hideOnNarrow and no value gets no line on the native detail page of a list row. Other empty columns still show the placeholder.
-->
