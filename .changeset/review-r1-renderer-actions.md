---
"@cosmicdrift/kumiko-renderer": patch
---

Row actions and previews hold up under review findings: a `rowClick` row action whose `disabled` condition matches no longer fires from a click on the row body (entityList, projectionList, relatedList), and a relatedList locked by `rowActionsWhen` ignores the row-body click of its `rowClick` action. An actionForm preview with `submitDisabledField` keeps the submit locked while the answer for the current values is pending. A cell editor select shows the chosen value at once and is locked while its write runs. The name column of a `display: "list"` preview and the dynamic submit label are translated once.

<!-- kumiko-changes
feature: renderer
type: fix
title: Row-click, preview gate and cell editor review fixes
detail: A rowClick row action honors `disabled` on the row body in entityList, projectionList and relatedList; a relatedList locked by `rowActionsWhen` ignores the rowClick action's row-body click. ActionFormPreviewPanel locks the submit while a `submitDisabledField` answer is pending (debounce window and in-flight query). DataTableCellEditor gains `disabled`; the relatedList cell editor shows the chosen value optimistically and locks the select during the write. The display "list" preview translates its name column like `titleField`. RenderEdit gains `submitLabelText` for already translated submit labels, so dynamic labels are no longer run through `translate` twice.
-->
