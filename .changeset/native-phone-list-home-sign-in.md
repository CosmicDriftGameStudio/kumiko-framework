---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native app: the bottom bar's "More" is translated. A list row's second line may wrap to three lines, a short state stands in full beside the row's button, and rows without a state start at the same edge as the others. Section headings of the start page line up with its cards. Above a bottom bar, the create button of a dashboard start page shows the plus alone. Buttons no longer stay announced as busy to screen readers after loading. The legal links under the sign-in stand closer together. On a locked account the unlock link stands directly under the error message. On Android forms the bar's save button reads "Save", the title never breaks inside a word, a form with its own heading has no second title in the bar, and the back arrow sits where detail pages have it. A form without fields shows its docked hint at the top; in a sheet the hint stays above the gesture area. Section titles are larger than field headings and aligned with the fields. Destructive form actions are red, the sheet has one "Done" button, and tab labels and row names are no longer cut or broken inside a word. Short lists to be read stand on the detail page itself (read-only ones, and ones without a header that offer no way to add), up to ten rows. A row's labelled button stands under its text. Read-only values carry no required mark, read-only references included. While a list is being sorted, the Android bar shows the "Done" button and rows hide their labelled button. In a row editor the sheet is named after the first column, only possible moves are offered, the buttons read "Add …" and "Remove", and it is closed with "Done". A row of a related list whose record has a detail screen opens that screen. On Android a list with several create actions offers all of them behind its floating button. An email address in a list row breaks behind the "@" and stands on a line of its own; a web-only section with `valueField` shows its value on every look. A row whose only action is its button has no "⋮". Picking a page from "More" opens it afresh, and a tap on the bottom bar leaves an open password page. The notification settings name the address alarms go to, their mail rows carry the explanation and an arrow, and who else gets alarms is only told to someone who gets none. A form that saves at once shows no "no unsaved changes" bar. Named filters stay above the list, however short it is, and the chosen chip is announced and ticked. The note card above a form keeps the same distance as two fields.

<!-- kumiko-changes
feature: renderer
type: fix
title: Phone lists, home and sign-in in the native app
detail: Layout, wording and behaviour fixes for list rows, the Android bottom bar, forms, sheets and the sign-in screen.
-->
