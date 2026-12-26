---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

In a list with `expandableRow` and `phoneRow.countField`, a row with sub-rows whose `badgeToneField` shows a warning or failure starts open. The web toolbar no longer has an "Expand all" button; rows open one by one. `optionsQuery` rows of a `display: "grouped"` multi-select take a `group` text that stands as a heading above them on the web. In the app, swiping a delete that opens its own form opens that form and no longer hides the row or reports it as deleted. `Card` takes `options.flat`, which drops the drop shadow and nothing else.

Existing options: `framed: false` also drops border, background and radius.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Disturbed groups start open, headings in grouped choices, swipe to delete respects its own form
detail: Return `group` from the optionsQuery handler to put a heading above the rows.
-->
