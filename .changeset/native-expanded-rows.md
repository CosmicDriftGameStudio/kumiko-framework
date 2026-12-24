---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native apps: where rows have a detail page, a list with `expandableRow` no longer expands; the sub-list is one card on the row's page, with the row's button as its last row. A new optional `phoneRow` on `entityList` and `relatedList` sets the phone row's subtitle, puts a status line under the detail page's title and a link card on top of it, and hides columns there. A status column's `badgeDetailField` now shows in the phone row and on the detail page. Row decorations refresh when a record outside the shown rows changes, and a reopened list no longer keeps the old ones. The length counter of a text field keeps the row's inset on the iPhone. The mark that opens a row is a full-size chevron, and a form section's heading keeps clear of an outlined field on Android.

On the iPad a form that rises as a sheet stands in the middle instead of filling the screen, and a mounted list header that draws nothing takes no room.

Rows can be arranged by hand: `expandableRow.arrange` gives rows and sub-rows a drag handle on phone, tablet and web, with arrow keys on the web and "move up/down" for screen readers in the app. A multi-select with `display: "grouped"` is a searchable checklist of groups, a preview with `placement: "docked"` stays in view at the bottom of the drawer or sheet, and an action form's `undo` puts "Undo" on its success toast.

On the web a list that fits the smallest page size shows its range without page buttons and page-size select.

Existing options: no option lets a user set the order of a list; `defaultSort` only reads a stored one. `display: "checkboxes"` shows no groups and no search, and `placement: "beforeFields"` scrolls away with the fields. `phoneRow` replaces nothing. A table shows status, count and incident as columns side by side, a phone row has one line for them, and which field carries that sentence or opens which record is known only to the app. `cardTitle`, `cardBadge` and `badgeDetailField` place single columns and can neither replace the subtitle nor link a second record.

<!-- kumiko-changes
feature: renderer
type: fix
title: Sub-lists on the detail page and phone row options in native lists
detail: With a navigation, a native `expandableRow` list draws no toggle; a tap opens the row's detail page, which shows the sub-list under the section's title and the `display: "button"` action as the card's last row. Without a navigation, or where rows open their own page, the list expands as before. Rows opened from the sub-list start their detail page with "Belongs to" (new i18n key `kumiko.list.row.parent`). `phoneRow` takes `summaryField`, `pageStatusField`, `hidesOnPage` and `link`; the web renderer ignores it. The app no longer starts when `phoneRow` names an unknown field or screen. A list embedded in a page draws its server groups and its `bodyOverride`. `useRowDecoration` asks again for every shown row when the live signal names a record that is no row of the list, and it no longer takes a kept answer for the fresh one. `badgeDetailField` is drawn behind the status, on its own where the system look hides a settled status.
migration: None. An app with its own locale adds `kumiko.list.row.parent`.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Lists arranged by dragging, grouped checklist, docked preview, undo on the success toast
detail: `expandableRow.arrange` (`handler`, `hint`) draws a drag handle on rows and sub-rows. The handler gets `{ id, parentId, beforeId }`; the toast after a move offers "Undo", which sends the former position. The handles disappear while the list is searched, filtered, grouped or sorted by a column, and while it has more rows than are loaded, so set a `pageSize` it rarely exceeds. On the web an arranged list has no sort arrows in its header, and a sub-list with `showHeader: false` puts its columns under those of the outer table. On the iPhone an unused filter sits in the "..." menu beside "Expand all". The boot stops when the handler is not registered, or when `defaultSort` names an unknown field. `phoneRow` also takes `countField` and `countLabelField`. `display: "grouped"` on a multiSelect needs `optionsQuery` rows that name their group in `parent`. `preview.placement: "docked"` pins the preview to the bottom of a drawer or sheet. A preview that declares only `bannerField` draws no empty panel. A drawer or sheet with unsaved input asks once before it closes: a custom `Drawer` or `Sheet` primitive calls `onDiscard` instead of `onOpenChange(false)` when the user has already confirmed. `undo` on an action form names a handler and the success payload's field to send. On Android an arranged list has its create action in the app bar; a floating button would cover the openers at the end of the rows. On Android a form in a sheet has its main action in the sheet's bar, beside a cross that closes, and the sheet ends above the keyboard. A select with `display: "radio"` draws one row per choice in the native app. A choice that had no value before is no longer marked "changed". On a phone, a web list sorted by a field that is no column reads "Own order" instead of the field name.
migration: None. An app with its own locale adds `kumiko.list.arrange.*`, `kumiko.list.row.expand-all`, `kumiko.list.row.collapse-all` and `kumiko.list.sort.own`.
-->
