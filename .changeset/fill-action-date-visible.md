---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

`fillAction` also works on a date field (the query result must be a `yyyy-mm-dd` string), takes an optional `visible` condition (while it is false for the form values, the field renders without the button) and optional `facts` shown under the field after a fill. A failed query shows its own message when it has one. A field with a fill button or a description under its control aligns its form row to the top, so the neighbouring field no longer sits lower than its label row.

<!-- kumiko-changes
feature: renderer
type: improvement
title: fillAction on date fields and an optional visible condition
detail: A fillAction button can now sit beside a date field, filling it from a yyyy-mm-dd query result. fillAction.visible takes the same condition as a field's visible and hides the button while it is false; its field names must belong to the same form (boot rule form/fill-action-unknown-field). A query failure with its own translatable message (i18n key or unprocessable reason) shows that message instead of the generic "Could not fetch a suggestion". fillAction.facts lists result fields (same shape as actionForm successFacts, label an i18n key, dates formatted) as label/value rows under the field after a fill, until the value is changed by hand. In the flow layout a row now aligns to the top as soon as one of its fields has a fill button or a description under the control; before, the shorter neighbour was pushed to the bottom of the row.
-->
