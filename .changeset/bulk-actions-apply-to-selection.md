---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

The selection bar of a list shows only the bulk actions that apply to at least one selected row. For existing lists this means the button is gone when every selected row is hidden by the row action's `visible`, where the run used to skip all rows and report them as skipped; the new key `kumiko.list.bulk.none-applicable` ("No action applies to the selected rows.") appears in the bar instead. A bulk form action takes an optional `visible` condition that filters the rows handed to the form; boot checks its shape and, on an entity list, its field names. An action-form preview reloads once after a successful submit that leaves the form open.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Bulk actions that apply to no selected row are hidden
detail: The selection bar lists only actions matching a selected row and shows the new text kumiko.list.bulk.none-applicable when none matches; ListBulkFormAction gets an optional visible condition, and the action-form preview reloads after a successful submit so its gate follows the new state.
-->
