---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
---

Android lists and forms follow Material in ten places users stumbled over, the character counter appears only near the limit, and the member list shows dates without the time of day.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Android lists name the create action, keep one card while rows open and move "expand all" into the menu
detail: The floating create button carries its label and also shows on sortable lists; the bare plus in the top bar is gone. "Expand all" is an entry of the "..." menu instead of a text button in the bar. An open row no longer splits the list into separate cards on Android.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Grouped multi-select uses square checkboxes on Android, list chevrons and shows the search only above ten choices
detail: Android draws Material checkboxes, iOS keeps the round marks. Groups open with the same down/up chevron as list rows on both systems. The search field appears once groups and their rows add up to more than ten choices.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: The character counter appears from 80 percent of the limit
detail: A field with `maxLength` shows "n / max" once the input reaches 80 percent of the limit, on web and native. The limit itself is unchanged, and the counter stays as an error above it.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Android forms: no drag handle on a sheet with a close button, aligned group headings, red required mark
detail: A sheet that shows a top bar with a close button draws no drag handle. Group headings align with the outlined fields. The required asterisk uses the destructive colour as on iOS and web.
-->

<!-- kumiko-changes
feature: tenant
type: improvement
title: The member list shows dates without the time of day, and the secrets entry carries a lock
detail: The columns "created" and "last activity" use the date format. The secrets entry in the navigation carries a lock symbol so it differs from token entries with a key.
-->
