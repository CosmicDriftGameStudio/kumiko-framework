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
type: improvement
title: actionForm options mailto, fillOnChange and formLink
detail: `mailto` opens the message in the user's mail program and saves only after they confirm it was sent; the unsent text survives a reload until then. `fillOnChange` fills text fields from a query when its params change and never overwrites what was typed. `formLink` puts a line below the form that leads to another screen. A `mailto` form says under its fields when the message is saved, and copying the text is a frameless button before the main one.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Drawers can open as a dialog and keep their columns
detail: A drawer action takes `width: "dialog"`. Sections declaring `columns` now lay out side by side inside a drawer from 380px width. Confirm dialogs open from the bottom on phones. Drawers use the surface of the page content, dialogs and the image lightbox the same dark unblurred veil as drawers, and a form in a drawer no longer shows a Cancel button beside the drawer's close button.
-->

Discarding unsaved input in the leave dialog also drops the unsent mail draft.

Existing options: `fillOnChange` fills several fields from a query, while `fillAction` and `aiAssist` fill one field (the latter marked as AI text), `derive` cannot query and `load` runs once; nothing but `mailto` sends through the user's own mail program, and which fields its `confirmFields` moves into the question depends on the form, so no fixed default fits; `successLinks` only appear after a submit, so a link to another screen under the unsent form needs `formLink`, whose `prompt` keeps the question plain text and only the action a link.
