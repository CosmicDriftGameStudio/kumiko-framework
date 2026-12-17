---
"@cosmicdrift/kumiko-renderer": patch
---

The app lock now covers sheets, the photo viewer and other system-presented screens: its cover and lock page sit in a layer above them (`LockOverlay` in `NativeSystemControls`, set by `iosSystemControls` with `FullWindowOverlay` from `react-native-screens` and by `androidSystemControls` with a modal that ignores the back button), so a locked app shows nothing, and sheet and typed text are unchanged after unlocking. Locking closes the keyboard, and a tapped notification opens its screen after the unlock. Bindings without `LockOverlay` keep the plain cover view. A system question (`Alert`) that is open when the lock engages stays tappable in its own window, so its confirming button now does nothing after the lock engaged (core questions do it themselves; apps wrap their own with `untilLocked`).

<!-- kumiko-changes
feature: renderer
type: improvement
title: The app lock also covers open sheets and the photo viewer
detail: The cover and lock page of `appLock` were a view in the app root, so a native modal (sheet, photo viewer, row menu, system preview) stayed readable and usable without Face ID. They now sit in `NativeSystemControls.LockOverlay`: `iosSystemControls` uses `FullWindowOverlay` of `react-native-screens`, `androidSystemControls` a modal without animation whose back button does nothing. The app stays mounted underneath, so sheet and typed text are unchanged after unlocking; the keyboard is closed when the app locks or is covered. A tapped notification waits for the unlock, so its screen never opens above the lock. A binding without `LockOverlay` keeps the plain view. System alerts (`Alert`) live in their own window above the overlay and are not covered; their confirming button does nothing once the lock engaged (`untilLocked`, applied by `showNativeConfirm` and the dialog; apps wrap their own `Alert.alert` buttons).
migration: None for apps that spread `iosSystemControls` or `androidSystemControls`. Apps with their own controls can set `LockOverlay`.
-->
