---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native apps: the list inside an expanded row draws as one card without the empty space of a page header, the row's button stands below it, and the detail page of an inner row names the row it belongs to. A status column's `badgeDetailField` now shows in the phone row and on the detail page. Row decorations refresh when a record outside the shown rows changes, and a reopened list no longer keeps the old ones. The length counter of a text field keeps the row's inset on the iPhone. The mark that opens a row is a full-size chevron, and a form section's heading keeps clear of an outlined field on Android.

<!-- kumiko-changes
feature: renderer
type: fix
title: Expanded rows and status details in native lists
detail: An expandable native row no longer draws its `display: "button"` action at the row's end but below the opened content; it stays in the menu and the swipe. Rows opened from the inner list start their detail page with "Belongs to" (new i18n key `kumiko.list.row.parent`). A list embedded in a page or an expanded row draws its server groups and its `bodyOverride`. `useRowDecoration` asks again for every shown row when the live signal names a record that is no row of the list, and it no longer takes a kept answer for the fresh one. `badgeDetailField` is drawn behind the status, on its own where the system look hides a settled status.
migration: None. An app with its own locale adds `kumiko.list.row.parent`.
-->
