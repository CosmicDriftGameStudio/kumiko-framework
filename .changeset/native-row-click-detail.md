---
"@cosmicdrift/kumiko-renderer": patch
---

In the native app a tap on a list row goes straight to the detail page its `rowClick` action names.

<!-- kumiko-changes
feature: renderer
type: improvement
title: A native list row opens the detail page of its rowClick action directly
detail: In a native entityList or projectionList whose `navigate` row action is marked `rowClick: true` and points at a `projectionDetail` screen (by `screen` or by `entity`), a tap now opens that screen, as in the browser. Before, the tap opened a page drawn from the row's columns, with the action as a button on it. The other row actions stay in the swipe, the hold menu (iPhone) and the dots (Android). A `rowClick` action that opens a form or a drawer keeps the page drawn from the row.
migration: None.
-->
