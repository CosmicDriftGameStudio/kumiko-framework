---
"@cosmicdrift/kumiko-renderer": patch
---

`homeCreateEntries` on `KumikoNativeRoot` and `KumikoNativeApp` sets the start page's plus entries.

<!-- kumiko-changes
feature: renderer
type: improvement
title: The native start page's plus can list the app's own entries
detail: `homeCreateEntries: [{ screenId, label, iconKey? }]` replaces the entries derived from the lists in the iOS header and the Android floating button. An empty list shows no plus, one entry opens on the first tap, and `screenId` may name an `appScreens` page. Entries whose screen does not exist or the user may not open are left out; `hiddenScreens`/`visibleScreens` do not apply to them. Without the prop nothing changes. The account page's workspace choice also leaves out workspaces whose menu `hiddenScreens`/`visibleScreens` empty.
migration: None.
-->
