---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A `projectionList` can open a screen from a click or tap anywhere on a row with `rowLink: { screenField, paramsField }`, the same two row fields a link column and a dashboard list row link use. On the phone the whole row is the target, not only a small link text.

<!-- kumiko-changes
feature: renderer
type: improvement
title: A projectionList row opens the screen its own fields name
detail: `rowLink` on a `projectionList` takes `screenField` (row field holding the qualified screen name) and an optional `paramsField` (row field holding the params object, `entityId` opens that record). A click on the row in the browser and a tap on the row in the native list open that screen through the same resolver as `linkScreenField`. It beats the app-wide `onRowClick`; a row without a screen does nothing. Boot fails when `rowLink` is combined with a row action marked `rowClick: true`, when a field name is empty or missing, or when a named field is not in the query output.
affects: rowLink, projectionList, screenField, paramsField
migration: None.
-->
