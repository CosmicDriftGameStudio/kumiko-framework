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

Existing options: `phoneRow` replaces nothing. A table shows status, count and incident as columns side by side, a phone row has one line for them, and which field carries that sentence or opens which record is known only to the app. `cardTitle`, `cardBadge` and `badgeDetailField` place single columns and can neither replace the subtitle nor link a second record.

<!-- kumiko-changes
feature: renderer
type: fix
title: Sub-lists on the detail page and phone row options in native lists
detail: With a navigation, a native `expandableRow` list draws no toggle; a tap opens the row's detail page, which shows the sub-list under the section's title and the `display: "button"` action as the card's last row. Without a navigation, or where rows open their own page, the list expands as before. Rows opened from the sub-list start their detail page with "Belongs to" (new i18n key `kumiko.list.row.parent`). `phoneRow` takes `summaryField`, `pageStatusField`, `hidesOnPage` and `link`; the web renderer ignores it. The app no longer starts when `phoneRow` names an unknown field or screen. A list embedded in a page draws its server groups and its `bodyOverride`. `useRowDecoration` asks again for every shown row when the live signal names a record that is no row of the list, and it no longer takes a kept answer for the fresh one. `badgeDetailField` is drawn behind the status, on its own where the system look hides a settled status.
migration: None. An app with its own locale adds `kumiko.list.row.parent`.
-->
