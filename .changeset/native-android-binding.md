---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Android binding for the native shell (`./native-android`) and Android variants of forms, lists, choices and feedback.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native shell follows Android
detail: New export `./native-android` with `androidSystemControls` (Material symbols for every symbol key, date and time as system dialogs, swipe row). On Android the form saves from a filled text button in the bar with X on the left and no footer; leaving with changes asks in a dialog (Discard/Save); New opens as a full page; Edit in the detail bar is a pencil. Lists: long press starts multi-select with an "n selected" bar (delete, overflow), swipe deletes without asking and offers Undo in a snackbar. Choices open as a page with radio rows or checkboxes, long option lists search full screen with the hit highlighted. iOS is unchanged.
-->
