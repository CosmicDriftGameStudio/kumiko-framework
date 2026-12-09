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

<!-- kumiko-changes
feature: renderer
type: improvement
title: Material 3 look on Android
detail: Discard and delete questions use a rounded Material 3 dialog with Cancel, single choices with up to five options open as a radio dialog, edit and create forms use outlined text fields with a floating label, home and lists get a collapsing medium title, the search pill opens a full-screen search and create sits on a floating action button. Swipe delete names the row in the snackbar and runs only when it expires.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Control contract tests for both bindings
detail: Every meaning of the native control contract has a behaviour test against the iOS and the Android binding, and the guard `native-control-contract` reports meanings without a binding. Closed swipe actions and fallback symbols are hidden from assistive technology; iOS rows without a status show an initials avatar.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Unregistered list header slot opens no empty toolbar
detail: A list screen whose `slots.header` component is not registered on the current platform (for example a web-only component in the native app) no longer reserves an empty toolbar above the rows. The dev warning about the missing registration stays.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Native lists and dashboard tiles reuse their date formatters
detail: Timestamp cells and dashboard figures no longer build a new `Intl.DateTimeFormat` on every render. Hermes on Android creates an ICU calendar per construction, which stalled the JS thread on longer lists.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Material 3 colour roles and switch on Android
detail: The native theme derives primaryContainer, secondaryContainer, surfaceContainerHighest and outline from the app's primary, light and dark. On Android the floating button, the selection and the date and time dialogs use them, and switches follow the Material 3 shape. iOS keeps its system look.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Readable search hits and named delete question
detail: Search hits on the native start page show the same text as the list row (translated keys, option labels, formatted values) instead of raw values. A search without hits adds a hint line on Android, and deleting one selected entry names it.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Confirming a shown date or time no longer marks the field as changed
detail: Confirming the date or time a native date, timestamp or located-timestamp field already shows (iOS and Android) emits nothing, so a stored instant with seconds is not rewritten. The Android selection mode ends when the selected row disappears after a refetch, and the default note of a money setting uses the field's own currency instead of EUR.
-->
