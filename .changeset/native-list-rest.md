---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native app offers actions that ask for a typed word, range and search filters, dimmed, struck-through and filled rows, choices edited in the row, and files and pictures on detail pages.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native lists and detail pages cover typed confirmation, range filters, row looks, cell editors and files
detail: Row, section, toolbar and bulk actions with typeToConfirm ask for the word on iPhone (system prompt) and Android (dialog with a locked button) instead of being left out. A list with a date range, a number range or a server-searched facet opens a filter sheet from the filter button. rowMuted, rowStruck, rowFill and cellEditor are drawn. A column or detail field may carry native { format: "file" } or { format: "image" } next to its React component, so the web keeps its cell and the app draws the file.
-->
