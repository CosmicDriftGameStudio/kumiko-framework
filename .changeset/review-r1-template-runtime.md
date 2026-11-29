---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-testing": patch
---

Template editor: the date format control is hidden only when the editor knows its date variables and the variable is not one of them, a set date style stays editable, and date item fields of repeat rows no longer mark a top-level variable of the same name (`dateVariableNames` now returns `list.field` for item fields). A pasted table cell with line breaks keeps its lines. Entity row repair logs error kinds instead of messages. Short recordings read their panels per scene, and `ShortTexts.hook` is a three-line tuple.

<!-- kumiko-changes
feature: template-resolver
type: fix
title: Date format control and table paste keep their data
detail: The date format control stays available in editors without a variable schema and for variables that already carry a style. Date item fields of repeat rows are keyed as list.field, so they no longer switch a top-level variable of the same name to a date. Pasted table cells split at line breaks. dateVariableNames now returns list.field keys for item fields; callers that pass its result to the editor need no change.
-->
