---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Forms: send through the user's mail program, fill fields from a query, a link below the form, dialog drawers, and two-column sections inside drawers.

<!-- kumiko-changes
feature: framework
type: feature
title: actionForm options mailto, fillOnChange and formLink
detail: `mailto` opens the message in the user's mail program and saves only after they confirm it was sent; the unsent text survives a reload until then, and `recipientLine` words the line under that question. `fillOnChange` fills text fields from a query when its params change and never overwrites what was typed. `formLink` puts a line below the form that leads to another screen.
-->

<!-- kumiko-changes
feature: framework
type: change
title: Drawers can open as a dialog and keep their columns
detail: A drawer action takes `width: "dialog"`. Sections declaring `columns` now lay out side by side inside a drawer from 380px width. Confirm dialogs open from the bottom on phones.
-->

Discarding unsaved input in the leave dialog also drops the unsent mail draft.
